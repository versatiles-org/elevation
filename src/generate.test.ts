import { describe, it, expect } from 'vitest';
import type { ProgressData } from '@versatiles/versatiles-rs';
import {
	createProgressLogger,
	formatDuration,
	formatProgress,
	parseBbox,
	parseZoom,
	resolveOutput,
	selectTargets,
	TARGETS,
} from './generate.js';

describe('TARGETS', () => {
	it('names each container after its tileset, ending with the format', () => {
		// download.versatiles.org and tiles.versatiles.org know the tilesets by these names.
		expect(Object.values(TARGETS).map((target) => target.filename)).toEqual([
			'elevation-raster.versatiles',
			'hillshade-raster.versatiles',
			'contour-vector.versatiles',
		]);
	});
});

describe('resolveOutput', () => {
	it('puts the container into OUTPUT_DIR', () => {
		expect(resolveOutput('e.versatiles', undefined, 'sftp://u@host:23/in/')).toBe('sftp://u@host:23/in/e.versatiles');
	});

	it('prefers --output, which needs no OUTPUT_DIR', () => {
		expect(resolveOutput('e.versatiles', 'dem.versatiles', 'sftp://u@host:23/in/')).toBe('dem.versatiles');
		expect(resolveOutput('e.versatiles', 'dem.versatiles', undefined)).toBe('dem.versatiles');
	});

	it('fails without either, instead of filling the local disk', () => {
		expect(() => resolveOutput('e.versatiles', undefined, undefined)).toThrow('OUTPUT_DIR is not set');
	});
});

describe('selectTargets', () => {
	it('selects all targets when none are named', () => {
		expect(selectTargets([])).toEqual(['elevation', 'hillshade', 'contours']);
	});

	it('keeps named targets once each, in the given order', () => {
		expect(selectTargets(['hillshade', 'elevation', 'hillshade'])).toEqual(['hillshade', 'elevation']);
	});

	it('rejects unknown targets', () => {
		expect(() => selectTargets(['contour'])).toThrow('Unknown target: contour');
	});
});

describe('TARGETS', () => {
	it('compresses the vector tiles of the contour lines, which dem_contour leaves uncompressed', () => {
		expect(TARGETS.contours.compress).toBe('brotli');
	});

	it('gives every target its own file name', () => {
		const filenames = Object.values(TARGETS).map((target) => target.filename);
		expect(new Set(filenames).size).toBe(filenames.length);
	});
});

describe('parseBbox', () => {
	it('parses west,south,east,north', () => {
		expect(parseBbox('5.9, 45.8,10.5,47.8')).toEqual([5.9, 45.8, 10.5, 47.8]);
	});

	it.each(['1,2,3', '1,2,3,x', '10,0,5,1', '0,10,1,5'])('rejects "%s"', (value) => {
		expect(() => parseBbox(value)).toThrow('--bbox');
	});
});

describe('parseZoom', () => {
	it('parses an integer zoom level', () => {
		expect(parseZoom('8')).toBe(8);
	});

	it.each(['-1', '31', '1.5', 'x', ''])('rejects "%s"', (value) => {
		expect(() => parseZoom(value)).toThrow('--max-zoom');
	});
});

const progress: ProgressData = { position: 1234, total: 10000, percentage: 12.34, speed: 56.4 };

describe('formatProgress', () => {
	it('shows percentage, counts and speed', () => {
		expect(formatProgress(progress)).toBe('12.3% (1234/10000 tiles, 56 tiles/s)');
	});

	it('prefixes the current step and appends the time left when known', () => {
		const eta = Date.UTC(2026, 10, 4, 12);
		const now = eta - (3 * 60 + 23) * 60000;
		const line = formatProgress({ ...progress, message: 'converting', etaTimestamp: eta }, now);
		expect(line).toBe('converting: 12.3% (1234/10000 tiles, 56 tiles/s, finished in 3.4 hours)');
	});
});

describe('formatDuration', () => {
	const SECOND = 1000;
	const MINUTE = 60 * SECOND;
	const HOUR = 60 * MINUTE;
	const DAY = 24 * HOUR;

	it('shows only the largest unit, with one decimal place', () => {
		expect(formatDuration(4 * DAY + 2.5 * HOUR)).toBe('4.1 days');
		expect(formatDuration(DAY)).toBe('1.0 days');
		expect(formatDuration(3 * HOUR + 23 * MINUTE)).toBe('3.4 hours');
		expect(formatDuration(HOUR)).toBe('1.0 hours');
		expect(formatDuration(12.5 * MINUTE)).toBe('12.5 minutes');
		expect(formatDuration(MINUTE)).toBe('1.0 minutes');
	});

	it('shows whole seconds under a minute', () => {
		expect(formatDuration(30.4 * SECOND)).toBe('30 seconds');
		expect(formatDuration(SECOND)).toBe('1 second');
	});

	it('moves to the larger unit instead of rounding up to a full one', () => {
		expect(formatDuration(59.8 * SECOND)).toBe('1.0 minutes');
		expect(formatDuration(59.97 * MINUTE)).toBe('1.0 hours');
		expect(formatDuration(23.97 * HOUR)).toBe('1.0 days');
	});

	it('shows an ETA in the past as 0 seconds', () => {
		expect(formatDuration(-90 * SECOND)).toBe('0 seconds');
	});
});

describe('createProgressLogger', () => {
	it('logs the first update and then at most once per interval', () => {
		const lines: string[] = [];
		let t = 0;
		const onProgress = createProgressLogger(
			(line) => lines.push(line),
			1000,
			() => t,
		);

		onProgress(progress);
		t = 500;
		onProgress(progress);
		t = 1000;
		onProgress(progress);

		expect(lines).toHaveLength(2);
	});
});
