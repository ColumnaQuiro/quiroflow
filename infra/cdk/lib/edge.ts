import {
  CfnOutput,
  Duration,
  SecretValue,
  aws_certificatemanager as acm,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
} from 'aws-cdk-lib'
import { Construct } from 'constructs'
import { BOOKING_FUNCTION, VIEWER_HOST_FUNCTION } from './cloudfront-functions'
import { DOMAINS, NAMES, ORG, ORIGIN_VERIFY } from './config'

export interface EdgeProps {
  /**
   * The ACM certificate for app.quiroflow.com and *.quiroflow.com. CloudFront reads certificates
   * only from us-east-1, and that is the ONE thing this design puts there: it
   * is requested once by hand (README.md), not by a stack, because a
   * CloudFormation stack in us-east-1 would need a CDK bootstrap there -- an
   * S3 bucket and an ECR repository in a Region the org's SCP keeps closed to
   * regional resources.
   */
  readonly certificateArn: string
}

/**
 * CloudFront for app.quiroflow.com and the clinics' own subdomains
 * (*.quiroflow.com). A global service, so it is declared in
 * the eu-west-1 stack like any other resource; no Lambda@Edge, only a
 * CloudFront Function.
 */
export class Edge extends Construct {
  readonly distribution: cloudfront.Distribution

  constructor(scope: Construct, id: string, props: EdgeProps) {
    super(scope, id)

    const expected = new RegExp(`^arn:aws:acm:${ORG.edgeRegion}:${ORG.prodAccount}:certificate/[0-9a-f-]+$`)
    if (!expected.test(props.certificateArn)) {
      throw new Error(`appCertificateArn must be an ACM certificate in ${ORG.edgeRegion} of ${ORG.prodAccount}, got "${props.certificateArn}"`)
    }
    const certificate = acm.Certificate.fromCertificateArn(this, 'AppCertificate', props.certificateArn)

    // Viewer-request functions (lib/cloudfront-functions.ts). CloudFront sends
    // the origin's own name as Host, because it validates the origin's
    // certificate against it; forwarding the viewer's Host instead would need
    // Caddy to hold a certificate for app.quiroflow.com and every clinic
    // subdomain. So the viewer's Host travels as x-viewer-host and Caddy puts
    // it back (`header_up Host {header.X-Viewer-Host}`). Only CloudFront can
    // reach 443, so the header cannot be forged from outside.
    const viewerHost = new cloudfront.Function(this, 'ViewerHost', {
      functionName: 'quiroflow-viewer-host',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'Pass the viewer Host to the origin as x-viewer-host',
      code: cloudfront.FunctionCode.fromInline(VIEWER_HOST_FUNCTION),
    })
    const booking = new cloudfront.Function(this, 'BookingViewer', {
      functionName: 'quiroflow-booking-viewer',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'x-viewer-host, and Accept-Language reduced to es|en|fr for the booking page cache',
      code: cloudfront.FunctionCode.fromInline(BOOKING_FUNCTION),
    })

    // The public booking page is the one HTML page worth caching: the app
    // sends s-maxage=60 for the anonymous page and private, no-store for
    // anything personal, and this policy only ever follows the origin.
    const bookingCache = new cloudfront.CachePolicy(this, 'BookingCache', {
      cachePolicyName: 'quiroflow-booking',
      comment: 'Booking page: origin Cache-Control, per host, per es|en|fr, every query string',
      minTtl: Duration.seconds(0),
      defaultTtl: Duration.seconds(0),
      maxTtl: Duration.hours(1),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList('accept-language', 'x-viewer-host'),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    })
    // Nuxt's build assets are content-hashed; the query string stays in the
    // key because builds/latest.json?t=... has to reach the origin.
    const assetsCache = new cloudfront.CachePolicy(this, 'NuxtAssetsCache', {
      cachePolicyName: 'quiroflow-nuxt-assets',
      comment: '/_nuxt: long-lived, query string in the key',
      minTtl: Duration.seconds(0),
      defaultTtl: Duration.days(1),
      maxTtl: Duration.days(365),
      headerBehavior: cloudfront.CacheHeaderBehavior.none(),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    })

    const origin = new origins.HttpOrigin(DOMAINS.origin, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
      readTimeout: Duration.seconds(60),
      keepaliveTimeout: Duration.seconds(60),
      // The security group admits every CloudFront distribution, not only
      // this one, so the host also asks for a value only this one knows
      // (Caddyfile). CloudFront overwrites the header if a visitor sends it.
      // CloudFormation resolves the reference; the template never holds it.
      customHeaders: {
        [ORIGIN_VERIFY.header]: SecretValue.secretsManager(NAMES.appEnvSecret, { jsonField: ORIGIN_VERIFY.secretField }).unsafeUnwrap(),
      },
    })

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `QuiroFlow ${DOMAINS.app}`,
      domainNames: [...DOMAINS.cloudFront],
      certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      // Europe and North America edges: every clinic and patient is in Europe.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      enableIpv6: true,
      // Everything dynamic by default: SSR pages, /api, auth, REST, Storage
      // and Realtime (WebSocket) all carry a person's session. The origin
      // waits 60 s for a response, as Netlify's functions did.
      defaultBehavior: {
        origin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        functionAssociations: [{ function: viewerHost, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
        compress: true,
      },
      additionalBehaviors: {
        '/_nuxt/*': {
          origin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: assetsCache,
          compress: true,
        },
        '/book/*': {
          origin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: bookingCache,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          functionAssociations: [{ function: booking, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
          compress: true,
        },
      },
    })

    new CfnOutput(this, 'DistributionDomainName', {
      value: this.distribution.distributionDomainName,
      description: `CNAME target for ${DOMAINS.cloudFront.join(' and ')} in Netlify DNS (at cutover)`,
    })
    new CfnOutput(this, 'DistributionId', { value: this.distribution.distributionId })
  }
}
