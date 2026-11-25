import { Router } from 'express';
import { prisma } from '../config/prisma';
import { requireAuth, AuthRequest } from './auth';

const router = Router();

// Save Slack Webhook URL for the logged-in user
router.post('/connect', requireAuth, async (req: AuthRequest, res) => {
  const { webhookUrl, channelName } = req.body;
  if (!webhookUrl) {
    return res.status(400).json({ error: 'webhookUrl is required' });
  }

  const integration = await prisma.slackIntegration.upsert({
    where: { userId: req.userId! },
    update: { webhookUrl, channelName: channelName || '#general' },
    create: {
      userId: req.userId!,
      accessToken: 'webhook',
      webhookUrl,
      channelName: channelName || '#general',
    },
  });

  res.json(integration);
});

router.delete('/disconnect', requireAuth, async (req: AuthRequest, res) => {
  await prisma.slackIntegration.deleteMany({ where: { userId: req.userId! } });
  res.json({ disconnected: true });
});

export default router;