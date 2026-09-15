import { reply, failure } from '@/lib/http';
import { publicServerConfig } from '@/lib/server-config';

export async function GET() {
  try {
    return reply(publicServerConfig());
  } catch (error) {
    return failure(error);
  }
}
