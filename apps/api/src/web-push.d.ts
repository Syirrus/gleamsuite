/** What GleamSuite uses of web-push, which comes without types. */
declare module "web-push" {
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function sendNotification(
    to: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL?: number; urgency?: "very-low" | "low" | "normal" | "high"; topic?: string; timeout?: number },
  ): Promise<{ statusCode: number }>;
}
