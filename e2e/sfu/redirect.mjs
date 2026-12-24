// Loaded before the server in the browser tests: what it would send to Cloudflare goes to the fake SFU instead.
const real = globalThis.fetch;
globalThis.fetch = (url, init) => real(String(url).replace('https://rtc.live.cloudflare.com', process.env.FAKE_SFU_URL), init);
