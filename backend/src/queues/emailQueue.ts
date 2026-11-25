import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis';

export const EMAIL_QUEUE_NAME = 'email-queue';

export interface EmailJobPayload {
emailJobId: string;
}

export const emailQueue = new Queue<EmailJobPayload>(EMAIL_QUEUE_NAME, {
connection: redisConnection,
defaultJobOptions: {
attempts: 3,
backoff: {
     type: 'exponential', delay: 5000,
},
removeOnComplete: 1000,
removeOnFail: 1000,
},
});