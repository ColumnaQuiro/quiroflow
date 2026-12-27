import {
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  aws_cloudwatch as cw,
  aws_cloudwatch_actions as cwActions,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_logs as logs,
  aws_s3 as s3,
  aws_scheduler as scheduler,
  aws_scheduler_targets as schedulerTargets,
  aws_sns as sns,
  aws_sns_subscriptions as subs,
} from 'aws-cdk-lib'
import type { Construct } from 'constructs'
import { join } from 'node:path'
import { ALARM_EMAIL, HOST_ADDRESS, NAMES, ORG } from './config'

/**
 * Reads the last day of both audit trails every morning and emails the owner
 * only when something stands out (trail-review/rules.mjs). It took GuardDuty's
 * place on 27 Dec 2026, by the owner's choice: cheaper, but once a day, and it
 * does not see network traffic.
 *
 * In the backups account, beside the logs: prod's credentials
 * cannot stop it. It only reads the logs. Two alarms
 * watch it, because a review that stopped running looks like a quiet day.
 */
export class TrailReviewStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props)

    const topic = new sns.Topic(this, 'ReviewTopic', { topicName: 'quiroflow-trail-review', displayName: 'QuiroFlow AWS', enforceSSL: true })
    topic.addSubscription(new subs.EmailSubscription(ALARM_EMAIL))

    const review = new lambda.Function(this, 'Review', {
      functionName: 'quiroflow-trail-review',
      description: 'Daily review of the audit trails: emails only what stands out',
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(join(__dirname, '..', 'trail-review')),
      memorySize: 512,
      timeout: Duration.minutes(5),
      environment: {
        BUCKET: NAMES.vaultTrailBucket,
        TOPIC_ARN: topic.topicArn,
        HOST_ADDRESS,
        MANAGEMENT_ACCOUNT: ORG.managementAccount,
        ACCOUNTS: JSON.stringify({ [ORG.prodAccount]: 'producción', [ORG.managementAccount]: 'principal' }),
      },
      logGroup: new logs.LogGroup(this, 'ReviewLogs', { logGroupName: '/quiroflow/trail-review', retention: logs.RetentionDays.THREE_MONTHS, removalPolicy: RemovalPolicy.DESTROY }),
    })
    const bucketArn = s3.Bucket.fromBucketName(this, 'VaultTrail', NAMES.vaultTrailBucket).bucketArn
    review.addToRolePolicy(new iam.PolicyStatement({ actions: ['s3:ListBucket'], resources: [bucketArn] }))
    review.addToRolePolicy(new iam.PolicyStatement({ actions: ['s3:GetObject'], resources: [`${bucketArn}/AWSLogs/*`] }))
    topic.grantPublish(review)

    new scheduler.Schedule(this, 'EveryMorning', {
      description: 'The daily review of the audit trails',
      // UTC, not Madrid: each run reads 24 hours, so the runs must be 24 hours apart.
      schedule: scheduler.ScheduleExpression.cron({ minute: '30', hour: '6' }),
      target: new schedulerTargets.LambdaInvoke(review, { input: scheduler.ScheduleTargetInput.fromObject({ time: scheduler.ContextAttribute.scheduledTime }) }),
    })

    const notify = new cwActions.SnsAction(topic)
    topic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AlarmsOfThisAccount',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [topic.topicArn],
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
    )
    new cw.Alarm(this, 'ReviewFailed', {
      alarmDescription: 'La revision diaria del registro de AWS ha fallado',
      metric: review.metricErrors({ period: Duration.hours(1), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cw.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(notify)
    new cw.Alarm(this, 'ReviewMissing', {
      alarmDescription: 'La revision diaria del registro de AWS no se ha ejecutado',
      metric: review.metricInvocations({ period: Duration.hours(1), statistic: 'Sum' }),
      comparisonOperator: cw.ComparisonOperator.LESS_THAN_THRESHOLD,
      threshold: 1,
      // One run in any 26 hours: a day, and room for a late one.
      evaluationPeriods: 26,
      datapointsToAlarm: 26,
      treatMissingData: cw.TreatMissingData.BREACHING,
    }).addAlarmAction(notify)
  }
}
