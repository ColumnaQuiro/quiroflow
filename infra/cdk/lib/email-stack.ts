import { CfnOutput, Duration, Stack, type StackProps, aws_cloudwatch as cw, aws_cloudwatch_actions as cwActions, aws_ses as ses, aws_sns as sns, aws_sns_subscriptions as subs } from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { DOMAINS, NAMES } from './config'

/**
 * What Amazon SES did with each email, told to the app: a configuration set
 * that the app's sends name, an SNS topic it reports to, and the topic's
 * subscription to /api/webhooks/ses.
 *
 * The sending identity (quiroflow.com, DKIM, MAIL FROM) is not here: it was
 * made by hand. And it is a stack of its own, not part of ProdStack, because a
 * deploy of that one can stop the host (README.md, "Deploying").
 */
export class EmailStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props)

    const topic = new sns.Topic(this, 'SesEvents', {
      topicName: NAMES.sesEventsTopic,
      displayName: 'QuiroFlow: what SES did with each email',
      enforceSSL: true,
      // SHA-256, the only one the webhook accepts.
      signatureVersion: '2',
    })
    // Not raw: the webhook checks the signature in SNS's envelope. Retries for
    // close to an hour, the most SNS allows, cover a release or a restart.
    topic.addSubscription(new subs.UrlSubscription(`https://${DOMAINS.app}/api/webhooks/ses`, {
      protocol: sns.SubscriptionProtocol.HTTPS,
      deliveryPolicy: {
        healthyRetryPolicy: { minDelayTarget: Duration.seconds(10), maxDelayTarget: Duration.seconds(120), numRetries: 50, backoffFunction: sns.BackoffFunction.LINEAR },
      },
    }))

    const configurationSet = new ses.ConfigurationSet(this, 'ConfigurationSet', {
      configurationSetName: NAMES.sesConfigurationSet,
      // An address that bounced for good or complained goes on the account's
      // suppression list, and SES stops trying it. Said here so that it does
      // not depend on the account's setting.
      suppressionReasons: ses.SuppressionReasons.BOUNCES_AND_COMPLAINTS,
    })
    configurationSet.addEventDestination('ToApp', {
      configurationSetEventDestinationName: 'app',
      destination: ses.EventDestination.snsTopic(topic),
      events: [
        ses.EmailSendingEvent.DELIVERY,
        ses.EmailSendingEvent.OPEN,
        ses.EmailSendingEvent.CLICK,
        ses.EmailSendingEvent.BOUNCE,
        ses.EmailSendingEvent.COMPLAINT,
        ses.EmailSendingEvent.REJECT,
      ],
    })

    // Events that never reach the app look like emails nobody opened.
    const alarm = new cw.Alarm(this, 'SesEventsNotDelivered', {
      alarmDescription: 'The app is not taking SES delivery events (/api/webhooks/ses)',
      metric: topic.metricNumberOfNotificationsFailed({ period: Duration.minutes(15), statistic: 'Sum' }),
      threshold: 10,
      evaluationPeriods: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cw.TreatMissingData.NOT_BREACHING,
    })
    const alarms = sns.Topic.fromTopicArn(this, 'AlarmTopic', this.formatArn({ service: 'sns', resource: NAMES.alarmTopic }))
    alarm.addAlarmAction(new cwActions.SnsAction(alarms))
    alarm.addOkAction(new cwActions.SnsAction(alarms))

    new CfnOutput(this, 'SesConfigurationSetName', { value: NAMES.sesConfigurationSet, description: 'NUXT_SES_CONFIGURATION_SET' })
    new CfnOutput(this, 'SesEventsTopicArn', { value: topic.topicArn, description: 'NUXT_SES_EVENTS_TOPIC_ARN' })
  }
}
