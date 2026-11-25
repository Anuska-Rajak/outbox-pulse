import { Router, Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/prisma';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'outbox-pulse-secret';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

export interface AuthRequest extends Request {
  userId?: string;
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const token = header.split(' ')[1];
    const payload = jwt.verify(token, JWT_SECRET) as { userId: string };
    req.userId = payload.userId;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

async function ensureDefaultSenders(userId: string) {
  const existing = await prisma.sender.count({ where: { userId } });
  if (existing > 0) return;

  const senders = [
    {
      email: process.env.ETHEREAL_USER_1 || 'sender1@ethereal.email',
      smtpUser: process.env.ETHEREAL_USER_1 || 'sender1@ethereal.email',
      smtpPass: process.env.ETHEREAL_PASS_1 || 'password1',
    },
    {
      email: process.env.ETHEREAL_USER_2 || 'sender2@ethereal.email',
      smtpUser: process.env.ETHEREAL_USER_2 || 'sender2@ethereal.email',
      smtpPass: process.env.ETHEREAL_PASS_2 || 'password2',
    },
  ];

  for (const s of senders) {
    await prisma.sender.upsert({
      where: { userId_email: { userId, email: s.email } },
      update: {},
      create: {
        userId,
        email: s.email,
        smtpUser: s.smtpUser,
        smtpPass: s.smtpPass,
        hourlyLimit: Number(process.env.MAX_EMAILS_PER_HOUR_PER_SENDER) || 200,
      },
    });
  }
}

// 1. Redirect to Google OAuth
router.get('/google', (_req, res) => {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || '',
    redirect_uri: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/auth/google/callback',
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'consent',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

// 2. Google OAuth Callback
router.get('/google/callback', async (req, res) => {
  const code = req.query.code as string;
  if (!code) return res.redirect(`${FRONTEND_URL}/login?error=missing_code`);

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID || '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
        redirect_uri: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/auth/google/callback',
        grant_type: 'authorization_code',
      }),
    });

    const tokenData: any = await tokenRes.json();
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile: any = await userRes.json();

    const user = await prisma.user.upsert({
      where: { googleId: profile.id },
      update: { name: profile.name, avatar: profile.picture },
      create: {
        googleId: profile.id,
        email: profile.email,
        name: profile.name || profile.email,
        avatar: profile.picture || null,
      },
    });

    await ensureDefaultSenders(user.id);

    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' });
    res.redirect(`${FRONTEND_URL}/auth/callback?token=${token}`);
  } catch (err: any) {
    console.error('Google OAuth error:', err.message);
    res.redirect(`${FRONTEND_URL}/login?error=oauth_failed`);
  }
});

// 3. Get current logged-in user
router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.userId },
    include: { senders: true, slackIntegration: true },
  });
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

export default router;