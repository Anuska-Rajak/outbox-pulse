import { Router } from 'express';
import { prisma } from '../config/prisma';
import { emailQueue } from '../queues/emailQueue';
import { elasticClient, EMAIL_INDEX, indexEmailJob } from '../config/elastic';
import { requireAuth, AuthRequest } from './auth';

const router = Router();

// 1. Schedule one or multiple emails (supports CSV bulk upload)
router.post('/schedule', requireAuth, async (req: AuthRequest, res) => {
  try {
    const {
      recipients, // string[]
      subject,
      body,
      startTime, // ISO string
      delayBetweenSeconds = 2,
      hourlyLimit,
      senderId,
    } = req.body;

    if (!Array.isArray(recipients) || recipients.length === 0 || !subject || !body) {
      return res.status(400).json({ error: 'recipients, subject, and body are required' });
    }

    const userId = req.userId!;
    const sender = senderId
      ? await prisma.sender.findFirst({ where: { id: senderId, userId } })
      : await prisma.sender.findFirst({ where: { userId } });

    if (!sender) {
      return res.status(400).json({ error: 'No sender configured for this user' });
    }

    if (hourlyLimit && Number(hourlyLimit) > 0) {
      await prisma.sender.update({
        where: { id: sender.id },
        data: { hourlyLimit: Number(hourlyLimit) },
      });
    }

    const baseTime = startTime ? new Date(startTime).getTime() : Date.now();
    const delayStepMs = Math.max(1000, Number(delayBetweenSeconds) * 1000);
    const createdJobs = [];

    for (let i = 0; i < recipients.length; i++) {
      const recipient = String(recipients[i]).trim();
      if (!recipient) continue;

      const scheduledTimeMs = Math.max(Date.now(), baseTime + i * delayStepMs);
      const scheduledAt = new Date(scheduledTimeMs);
      const bullDelay = Math.max(0, scheduledTimeMs - Date.now());

      const emailJob = await prisma.emailJob.create({
        data: {
          userId,
          senderId: sender.id,
          recipient,
          subject,
          body,
          scheduledAt,
          status: 'SCHEDULED',
        },
      });

      // Add delayed job to BullMQ (persisted in Redis, idempotent via jobId)
      await emailQueue.add(
        'send-email',
        { emailJobId: emailJob.id },
        { delay: bullDelay, jobId: emailJob.id }
      );

      await indexEmailJob({
        id: emailJob.id,
        userId,
        senderEmail: sender.email,
        recipient: emailJob.recipient,
        subject: emailJob.subject,
        body: emailJob.body,
        status: emailJob.status,
        scheduledAt: emailJob.scheduledAt,
        sentAt: null,
      });

      createdJobs.push(emailJob);
    }

    res.status(201).json({
      message: `Scheduled ${createdJobs.length} email(s)`,
      count: createdJobs.length,
      jobs: createdJobs,
    });
  } catch (err: any) {
    console.error('Schedule error:', err.message);
    res.status(500).json({ error: 'Failed to schedule emails' });
  }
});

// 2. Get Scheduled Emails
router.get('/scheduled', requireAuth, async (req: AuthRequest, res) => {
  const jobs = await prisma.emailJob.findMany({
    where: {
      userId: req.userId,
      status: { in: ['SCHEDULED', 'SENDING', 'RATE_LIMITED'] },
    },
    include: { sender: { select: { email: true } } },
    orderBy: { scheduledAt: 'asc' },
  });
  res.json(jobs);
});

// 3. Get Sent / Failed Emails
router.get('/sent', requireAuth, async (req: AuthRequest, res) => {
  const jobs = await prisma.emailJob.findMany({
    where: {
      userId: req.userId,
      status: { in: ['SENT', 'FAILED'] },
    },
    include: { sender: { select: { email: true } } },
    orderBy: { updatedAt: 'desc' },
  });
  res.json(jobs);
});

// 4. Search Emails (Elasticsearch with PostgreSQL fallback)
router.get('/search', requireAuth, async (req: AuthRequest, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);

  if (elasticClient) {
    try {
      const result = await elasticClient.search({
        index: EMAIL_INDEX,
        query: {
          bool: {
            must: [
              { term: { 'userId.keyword': req.userId! } },
              {
                multi_match: {
                  query: q,
                  fields: ['recipient', 'subject', 'body', 'status'],
                  fuzziness: 'AUTO',
                },
              },
            ],
          },
        },
        size: 50,
      });

      const hits = result.hits.hits.map((h: any) => h._source);
      return res.json(hits);
    } catch (err: any) {
      console.warn('Elasticsearch search fallback to DB:', err.message);
    }
  }

  // Fallback to PostgreSQL
  const jobs = await prisma.emailJob.findMany({
    where: {
      userId: req.userId,
      OR: [
        { recipient: { contains: q } },
        { subject: { contains: q } },
        { body: { contains: q } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  res.json(jobs);
});

export default router;