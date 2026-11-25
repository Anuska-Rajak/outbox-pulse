import { Worker, Job, DelayedError } from 'bullmq';
import nodemailer from 'nodemailer';
import { prisma } from '../config/prisma';
import { redis, redisConnection } from '../config/redis';
import { indexEmailJob } from '../config/elastic';
import { EMAIL_QUEUE_NAME, EmailJobPayload } from './emailQueue';

const WORKER_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 5;
const MIN_DELAY_MS = Number(process.env.MIN_DELAY_MS) || 2000;
const DEFAULT_HOURLY_LIMIT = Number(process.env.MAX_EMAILS_PER_HOUR_PER_SENDER) || 200;

async function sendSlackNotification(
  webhookUrl: string | null | undefined,
  text: string
) {
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  } catch (err: any) {
    console.error('Slack alert error:', err.message);
  }
}

function getHourWindowKey(senderId: string): string {
  const now = new Date();
  const hourBucket = `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}-${now.getUTCDate()}-${now.getUTCHours()}`;
  return `rate_limit:${senderId}:${hourBucket}`;
}

function getMsUntilNextHour(): number {
  const now = new Date();
  const nextHour = new Date(now);
  nextHour.setUTCHours(now.getUTCHours() + 1, 0, 5, 0); // +5s buffer
  return Math.max(1000, nextHour.getTime() - now.getTime());
}

export function startEmailWorker() {
  const worker = new Worker<EmailJobPayload>(
    EMAIL_QUEUE_NAME,
    async (job: Job<EmailJobPayload>, token?: string) => {
      const { emailJobId } = job.data;

      const emailJob = await prisma.emailJob.findUnique({
        where: { id: emailJobId },
        include: {
          sender: true,
          user: { include: { slackIntegration: true } },
        },
      });

      if (!emailJob) {
        console.warn(`EmailJob ${emailJobId} not found, skipping.`);
        return;
      }

      if (emailJob.status === 'SENT') {
        return;
      }

      // 1. Per-sender hourly rate limit check (Redis-backed, safe across restarts)
      const hourlyLimit = emailJob.sender.hourlyLimit || DEFAULT_HOURLY_LIMIT;
      const rateKey = getHourWindowKey(emailJob.senderId);
      const currentCount = await redis.incr(rateKey);
      if (currentCount === 1) {
        await redis.expire(rateKey, 3660); // ~1 hour TTL
      }

      if (currentCount > hourlyLimit) {
        // Undo the increment and reschedule cleanly into the next hour window
        await redis.decr(rateKey);
        const delayMs = getMsUntilNextHour();
        const nextScheduledAt = new Date(Date.now() + delayMs);

        await prisma.emailJob.update({
          where: { id: emailJob.id },
          data: {
            status: 'RATE_LIMITED',
            scheduledAt: nextScheduledAt,
          },
        });

        await job.moveToDelayed(Date.now() + delayMs, token);
        throw new DelayedError();
      }

      // 2. Mark as SENDING
      await prisma.emailJob.update({
        where: { id: emailJob.id },
        data: { status: 'SENDING' },
      });

      // 3. Send via Ethereal SMTP
      try {
        const transporter = nodemailer.createTransport({
          host: 'smtp.ethereal.email',
          port: 587,
          secure: false,
          auth: {
            user: emailJob.sender.smtpUser,
            pass: emailJob.sender.smtpPass,
          },
        });

        const info = await transporter.sendMail({
          from: emailJob.sender.email,
          to: emailJob.recipient,
          subject: emailJob.subject,
          text: emailJob.body,
          html: `<p>${emailJob.body.replace(/\n/g, '<br/>')}</p>`,
        });

        const sentAt = new Date();
        const updated = await prisma.emailJob.update({
          where: { id: emailJob.id },
          data: {
            status: 'SENT',
            sentAt,
            error: null,
          },
        });

        console.log(
          `Sent email ${emailJob.id} -> ${emailJob.recipient} | Preview: ${nodemailer.getTestMessageUrl(info)}`
        );

        // 4. Sync to Elasticsearch
        await indexEmailJob({
          id: updated.id,
          userId: updated.userId,
          senderEmail: emailJob.sender.email,
          recipient: updated.recipient,
          subject: updated.subject,
          body: updated.body,
          status: updated.status,
          scheduledAt: updated.scheduledAt,
          sentAt: updated.sentAt,
        });

        // 5. Slack alert
        await sendSlackNotification(
          emailJob.user.slackIntegration?.webhookUrl,
          `Email SENT to *${emailJob.recipient}* | Subject: "${emailJob.subject}" (via ${emailJob.sender.email})`
        );
      } catch (err: any) {
        const updated = await prisma.emailJob.update({
          where: { id: emailJob.id },
          data: {
            status: 'FAILED',
            error: err.message || 'SMTP send failed',
          },
        });

        await indexEmailJob({
          id: updated.id,
          userId: updated.userId,
          senderEmail: emailJob.sender.email,
          recipient: updated.recipient,
          subject: updated.subject,
          body: updated.body,
          status: updated.status,
          scheduledAt: updated.scheduledAt,
          sentAt: null,
        });

        await sendSlackNotification(
          emailJob.user.slackIntegration?.webhookUrl,
          `Email FAILED to *${emailJob.recipient}* | Error: ${err.message}`
        );

        throw err;
      }
    },
    {
      connection: redisConnection,
      concurrency: WORKER_CONCURRENCY,
      limiter: {
        max: 1,
        duration: MIN_DELAY_MS, // Enforces minimum delay between sends
      },
    }
  );

  worker.on('completed', (job) => {
    console.log(`Job ${job.id} completed`);
  });

  worker.on('failed', (job, err) => {
    console.error(`Job ${job?.id} failed:`, err.message);
  });

  console.log(
    `Email worker started (concurrency=${WORKER_CONCURRENCY}, minDelay=${MIN_DELAY_MS}ms)`
  );

  return worker;
}