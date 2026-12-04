export const HOST_CALLS_PER_SECOND = 2;
export const PACED_BURST = 10;
export const RATE_LIMIT_RETRIES = 40;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const limited = (error) => error?.name === "rate_limited" || /rate_limited/.test(String(error?.message ?? error));

export function createPacer({
  perSecond = HOST_CALLS_PER_SECOND,
  burst = PACED_BURST,
  retries = RATE_LIMIT_RETRIES,
  now = () => performance.now(),
  sleep = wait,
} = {}) {
  let tokens = burst;
  let last = now();
  let tail = Promise.resolve();

  const take = async () => {
    for (;;) {
      const at = now();
      tokens = Math.min(burst, tokens + ((at - last) / 1000) * perSecond);
      last = at;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      await sleep(Math.ceil(((1 - tokens) / perSecond) * 1000));
    }
  };

  const attempt = async (call) => {
    for (let tried = 0; ; tried += 1) {
      await take();
      try {
        return await call();
      } catch (error) {
        if (!limited(error) || tried >= retries) throw error;
        tokens = 0;
        last = now();
      }
    }
  };

  return {
    run(call) {
      const result = tail.then(() => attempt(call));
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
