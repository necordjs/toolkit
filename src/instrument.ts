import {
	getNodeAutoInstrumentations,
	getResourceDetectors
} from '@opentelemetry/auto-instrumentations-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import { NodeSDK } from '@opentelemetry/sdk-node';
import * as Sentry from '@sentry/nestjs';
import { Logger } from '@nestjs/common';

const logger = new Logger('OpenTelemetry');
const version = process.env.npm_package_version;

Sentry.init({
	dsn: process.env.SENTRY_DSN,
	release: `toolkit@${version}`,
	integrations: [
		// OpenTelemetry owns tracing; attach Sentry events to the active OTel span
		Sentry.openTelemetryIntegration(),
		// Add our Profiling integration
		nodeProfilingIntegration(),
		Sentry.httpIntegration(),
		Sentry.nestIntegration(),
		Sentry.onUncaughtExceptionIntegration(),
		Sentry.onUnhandledRejectionIntegration(),
		Sentry.consoleLoggingIntegration({ levels: ['log', 'warn', 'error'] })
	],
	// Set sampling rate for profiling
	// This is relative to tracesSampleRate
	profileSessionSampleRate: 1.0,
	profileLifecycle: 'manual'
});

// Spans are exported to Sentry over OTLP (Sentry v11 no longer ships a span processor/sampler)
const sentryOtlpEndpoint = process.env.SENTRY_DSN
	? Sentry.getOtlpTracesEndpoint(process.env.SENTRY_DSN)
	: undefined;

// The exporter listens on localhost by default, out of reach for a scraper outside the container
const metricReader = new PrometheusExporter({ host: '0.0.0.0', port: 8081 }, () =>
	logger.log('Prometheus scrape endpoint started on port 8081')
);

const resource = resourceFromAttributes({
	[ATTR_SERVICE_NAME]: 'toolkit',
	'service.namespace': 'necord',
	[ATTR_SERVICE_VERSION]: version
});

const instrumentations = [
	getNodeAutoInstrumentations(),
	new RuntimeNodeInstrumentation({
		monitoringPrecision: 5000
	})
];

export const otelSDK = new NodeSDK({
	resource,
	metricReaders: [metricReader],
	instrumentations,
	resourceDetectors: getResourceDetectors(),
	traceExporter: sentryOtlpEndpoint ? new OTLPTraceExporter(sentryOtlpEndpoint) : undefined
});

// You can also use the shutdown method to gracefully shut down the SDK before process shutdown
// or on some operating system signal.
process.on('SIGTERM', () => {
	otelSDK
		.shutdown()
		.then(
			() => logger.verbose('SDK shut down successfully'),
			err => logger.error('Error shutting down SDK', err)
		)
		.finally(() => process.exit(0));
});
