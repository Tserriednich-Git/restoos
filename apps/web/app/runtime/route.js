export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    { apiOrigin: process.env.PUBLIC_API_ORIGIN || 'http://localhost:3001' },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
