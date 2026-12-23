import { parseArgs } from 'node:util';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { convert, type MessageData, type ProgressData } from '@versatiles/versatiles-rs';
import { DATA_DIR, loadEnvFile, outputPath, readConfig } from './config.js';
import { contourPipeline, elevationPipeline, hillshadePipeline, pipelineProblems } from './pipelines.js';

/**
 * Generates the elevation containers from Mapterhorn's global DEM
 * (`planet.pmtiles`) and writes them to `OUTPUT_DIR` (see `.env.example`).
 */

/** How often to print a progress line, in milliseconds. */
const PROGRESS_INTERVAL = 10_000;

/** A container this script can generate. */
export interface Target {
	/** File name of the container inside `OUTPUT_DIR`. */
	filename: string;
	/** The VPL pipeline that produces it from the Mapterhorn source. */
	pipeline(sourceUrl: string): string;
	/**
	 * How to compress the tiles. Without it they keep the compression the
	 * pipeline gives them, which for vector tiles from `dem_contour` is none.
	 */
	compress?: 'brotli' | 'gzip';
}

export const TARGETS: Record<string, Target> = {
	elevation: { filename: 'elevation-raster.versatiles', pipeline: elevationPipeline },
	hillshade: { filename: 'hillshade-raster.versatiles', pipeline: hillshadePipeline },
	contours: { filename: 'contour-vector.versatiles', pipeline: contourPipeline, compress: 'brotli' },
};

/** Parse `--bbox west,south,east,north` in WGS84 degrees. */
export function parseBbox(value: string): [number, number, number, number] {
	const parts = value.split(',').map((part) => Number(part.trim()));
	if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
		throw new Error(`--bbox needs four numbers west,south,east,north, got "${value}"`);
	}
	const [west, south, east, north] = parts;
	if (west >= east || south >= north) {
		throw new Error(`--bbox needs west < east and south < north, got "${value}"`);
	}
	return [west, south, east, north];
}

/** Parse `--max-zoom`, an integer from 0 to 30. */
export function parseZoom(value: string): number {
	const zoom = /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
	if (!Number.isInteger(zoom) || zoom > 30) {
		throw new Error(`--max-zoom needs an integer from 0 to 30, got "${value}"`);
	}
	return zoom;
}

/** Where a target's container goes: `--output` if given, else into `OUTPUT_DIR`. */
export function resolveOutput(filename: string, output: string | undefined, outputDir: string | undefined): string {
	if (output !== undefined) return output;
	if (outputDir === undefined) {
		throw new Error('OUTPUT_DIR is not set. Set it in .env (see .env.example), or use --output.');
	}
	return outputPath(outputDir, filename);
}

/** The targets named on the command line, or all of them if none are named. */
export function selectTargets(names: string[]): string[] {
	if (names.length === 0) return Object.keys(TARGETS);
	const unknown = names.filter((name) => !(name in TARGETS));
	if (unknown.length > 0) {
		throw new Error(`Unknown target: ${unknown.join(', ')}. Known: ${Object.keys(TARGETS).join(', ')}`);
	}
	return [...new Set(names)];
}

/**
 * A duration in its largest fitting unit, e.g. `4.1 days`, `3.4 hours`,
 * `45.0 minutes` or `30 seconds`. A value that would round up to a full larger
 * unit is shown in that one, so there is no `60.0 minutes` or `24.0 hours`.
 */
export function formatDuration(milliseconds: number): string {
	const round = (n: number): number => Math.round(n * 10) / 10;
	const seconds = Math.max(0, Math.round(milliseconds / 1000));
	const minutes = round(seconds / 60);
	const hours = round(seconds / 3600);
	if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
	if (minutes < 60) return `${minutes.toFixed(1)} minutes`;
	if (hours < 24) return `${hours.toFixed(1)} hours`;
	return `${(seconds / 86400).toFixed(1)} days`;
}

/** One human-readable progress line, e.g. `12.3% (1234/10000 tiles, 56 tiles/s, finished in 3.4 hours)`. */
export function formatProgress(progress: ProgressData, now: number = Date.now()): string {
	const parts = [`${progress.position}/${progress.total} tiles`, `${progress.speed.toFixed(0)} tiles/s`];
	if (progress.etaTimestamp !== undefined) {
		parts.push(`finished in ${formatDuration(progress.etaTimestamp - now)}`);
	}
	const step = progress.message ? `${progress.message}: ` : '';
	return `${step}${progress.percentage.toFixed(1)}% (${parts.join(', ')})`;
}

/** Progress callback that prints at most one line per `interval` milliseconds. */
export function createProgressLogger(
	log: (line: string) => void,
	interval = PROGRESS_INTERVAL,
	now: () => number = Date.now,
): (progress: ProgressData) => void {
	let last = -Infinity;
	return (progress) => {
		const t = now();
		if (t - last < interval) return;
		last = t;
		log(formatProgress(progress, t));
	};
}

function logMessage({ type, message }: MessageData): void {
	if (type === 'error') console.error(message);
	else if (type === 'warning') console.warn(message);
	else console.log(message);
}

interface CliArgs {
	targets: string[];
	output?: string;
	sshIdentity?: string;
	bbox?: [number, number, number, number];
	maxZoom?: number;
	dryRun: boolean;
}

function parseCliArgs(): CliArgs {
	const { values, positionals } = parseArgs({
		options: {
			output: { type: 'string', short: 'o' },
			'ssh-identity': { type: 'string' },
			bbox: { type: 'string' },
			'max-zoom': { type: 'string' },
			'dry-run': { type: 'boolean' },
			help: { type: 'boolean', short: 'h' },
		},
		allowPositionals: true,
		strict: true,
	});

	if (values.help) {
		console.log(`Usage: npm run generate -- [target...] [options]

Generates elevation containers from the Mapterhorn DEM and writes them to
$OUTPUT_DIR. Settings are read from .env, see .env.example.

Targets: ${Object.keys(TARGETS).join(', ')} (default: all)

Options:
  -o, --output <target>    Output container path or SFTP URL, overriding
                           $OUTPUT_DIR. Only with a single target.
      --ssh-identity <f>   SSH identity file for SFTP (default:
                           $VERSATILES_SSH_IDENTITY, then the SSH agent and
                           the usual ~/.ssh keys)
      --bbox <w,s,e,n>     Only convert this area, in WGS84 degrees (for trial runs)
      --max-zoom <z>       Only convert up to this zoom level (for trial runs)
      --dry-run            Check the pipelines and write them to data/,
                           convert nothing
  -h, --help               Show this help`);
		process.exit(0);
	}

	const targets = selectTargets(positionals);
	if (values.output !== undefined && targets.length !== 1) {
		throw new Error('--output needs exactly one target');
	}

	return {
		targets,
		output: values.output,
		sshIdentity: values['ssh-identity'],
		bbox: values.bbox === undefined ? undefined : parseBbox(values.bbox),
		maxZoom: values['max-zoom'] === undefined ? undefined : parseZoom(values['max-zoom']),
		dryRun: values['dry-run'] ?? false,
	};
}

export async function main(): Promise<void> {
	loadEnvFile();
	const config = readConfig();
	const args = parseCliArgs();

	await mkdir(DATA_DIR, { recursive: true });

	// Write and check every pipeline before converting any, so a broken one
	// fails now rather than after the others have run for hours.
	const jobs = [];
	for (const name of args.targets) {
		const target = TARGETS[name];
		const vpl = target.pipeline(config.sourceUrl);
		const vplPath = join(DATA_DIR, `${name}.vpl`);
		await writeFile(vplPath, vpl + '\n');
		console.log(`Wrote pipeline to ${vplPath}`);

		const problems = pipelineProblems(vpl);
		if (problems.length > 0) {
			throw new Error(`Pipeline "${name}" is invalid:\n  ${problems.join('\n  ')}`);
		}
		jobs.push({ name, vplPath, filename: target.filename, compress: target.compress });
	}

	if (args.dryRun) {
		console.log('Pipelines are valid. Dry run, converting nothing.');
		return;
	}

	const outputs = jobs.map(({ filename }) => resolveOutput(filename, args.output, config.outputDir));

	for (const [i, { name, vplPath, compress }] of jobs.entries()) {
		const output = outputs[i];
		// versatiles builds the output beside the destination and renames it into
		// place only once it is complete, locally and over SFTP alike, so a crash
		// never leaves a corrupt container at the real path.
		console.log(`Converting ${name}: ${config.sourceUrl} -> ${output}`);
		if (!output.includes('://')) await mkdir(dirname(output), { recursive: true });
		await convert(
			vplPath,
			output,
			{ sshIdentity: args.sshIdentity, bbox: args.bbox, maxZoom: args.maxZoom, compress },
			createProgressLogger((line) => {
				console.log(line);
			}),
			logMessage,
		);
		console.log(`Conversion complete: ${output}`);
	}
}

const isEntry = process.argv[1]?.endsWith('generate.ts');
if (isEntry) {
	main().catch((err: unknown) => {
		console.error(err);
		process.exit(1);
	});
}
