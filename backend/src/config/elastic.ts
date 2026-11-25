import { Client } from '@elastic/elasticsearch';
import dotenv from 'dotenv';

dotenv.config();

const elasticUrl = process.env.ELASTICSEARCH_URL;
const elasticApiKey = process.env.ELASTICSEARCH_API_KEY;

export const elasticClient =
     elasticUrl && elasticApiKey && !elasticUrl.includes('YOUR_')
     ? new Client({
          node: elasticUrl,
          auth: { apiKey: elasticApiKey },
          })
     : null;

     export const EMAIL_INDEX = 'email_jobs';

     export async function indexEmailJob(job: {
     id: string;
     userId: string;
     senderEmail: string;
     recipient: string;
     subject: string;
     body: string;
     status: string;
     scheduledAt: Date;
     sentAt?: Date | null;
     }) {
     if (!elasticClient) return;
     try {
     await elasticClient.index({
          index: EMAIL_INDEX,
          id: job.id,
          document: {
          ...job,
          scheduledAt: job.scheduledAt.toISOString(),
          sentAt: job.sentAt ? job.sentAt.toISOString() : null,
          },
     });
     } catch (err: any) {
     console.error('Elasticsearch index error:', err.message);
     }
}