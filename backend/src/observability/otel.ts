/**
 * OTEL bootstrap. Must be imported first, before any other backend module,
 * so auto-instrumentation can patch Node's http/mongodb/etc. clients.
 *
 * Fixed conventions (not a choice): every component exports OTEL
 * traces/metrics/logs to a Collector, and shares these resource
 * attributes: service.name, service.namespace, service.version,
 * deployment.environment, cloud.provider/platform.
 *
 * Only the backend that renders these signals is a choice (plan: Grafana
 * Cloud free tier). The collector endpoint below is a PLACEHOLDER until
 * that account exists — see backend/.env.example.
 */
import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { Resource } from "@opentelemetry/resources";
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from "@opentelemetry/semantic-conventions";

const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "http://localhost:4318";

const resource = new Resource({
  [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME ?? "fishbowl-backend",
  "service.namespace": "fishbowl",
  [ATTR_SERVICE_VERSION]: process.env.npm_package_version ?? "0.1.0",
  "deployment.environment": process.env.DEPLOYMENT_ENVIRONMENT ?? "local",
  "cloud.provider": "gcp",
});

const sdk = new NodeSDK({
  resource,
  traceExporter: new OTLPTraceExporter({ url: `${otlpEndpoint}/v1/traces` }),
  metricReader: new PeriodicExportingMetricReader({
    exporter: new OTLPMetricExporter({ url: `${otlpEndpoint}/v1/metrics` }),
  }),
  instrumentations: [getNodeAutoInstrumentations()],
});

export function startOtel(): void {
  sdk.start();
}

export async function shutdownOtel(): Promise<void> {
  await sdk.shutdown();
}
