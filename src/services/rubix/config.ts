// Confirmed public production configuration. No administrative credentials belong here.
export const RUBIX_BACKEND_URL =
  import.meta.env.VITE_RUBIX_BACKEND_URL || 'https://ogkuwbdziljwbgspwoqp.supabase.co';
export const RUBIX_ANON_KEY =
  import.meta.env.VITE_RUBIX_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9na3V3YmR6aWxqd2Jnc3B3b3FwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY1MzYzNTgsImV4cCI6MjA5MjExMjM1OH0.iX0NQwuuf_ZMiT0vWmMZpb00xtk37IK03f8HKd6kO8E';
export const RUBIX_ACCOUNTS_API_URL =
  import.meta.env.VITE_RUBIX_ACCOUNTS_API_URL || `${RUBIX_BACKEND_URL}/functions/v1/rubix-accounts`;
export const CLIENT_VERSION = '0.5.0';
