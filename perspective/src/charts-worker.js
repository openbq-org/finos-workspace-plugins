export const CHARTS_WORKER_NAME = "viewer-charts";

export function routeChartsWorker({ Worker: Native, workerUrl, clientUrl }) {
  return class ChartsRoutedWorker extends Native {
    constructor(url, options) {
      const charts = options?.name === CHARTS_WORKER_NAME;
      super(charts ? workerUrl : url, charts ? { name: CHARTS_WORKER_NAME } : options);
      if (!charts) return;
      const post = this.postMessage.bind(this);
      this.postMessage = (data, transfer) =>
        post(data?.msg?.kind === "init" ? { ...data, msg: { ...data.msg, clientWorkerURL: clientUrl } } : data, transfer);
    }
  };
}
