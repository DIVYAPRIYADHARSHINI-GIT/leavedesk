// The demo company is in Bengaluru, so "today", weekends and holidays follow India time rather than the
// server's UTC clock. Imported first by the API so it runs before any date is computed.
process.env.TZ = 'Asia/Kolkata';

export const TIME_ZONE = 'Asia/Kolkata';
