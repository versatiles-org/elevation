import { checkVpl } from '@versatiles/versatiles-rs';

/**
 * The VPL pipelines that turn Mapterhorn's DEM into our containers. Each takes
 * the URL of the Mapterhorn PMTiles file and returns VPL text.
 */

/** Join pipeline steps the way `versatiles` prints them, one step per line. */
function pipe(...steps: string[]): string {
	return steps.join('\n| ');
}

/** Read the Mapterhorn PMTiles file. */
function source(sourceUrl: string): string {
	return `from_container filename='${sourceUrl}'`;
}

/**
 * The elevation tiles themselves. They are already quantized terrarium WebP, so
 * they pass through unchanged and only get our metadata.
 */
export function elevationPipeline(sourceUrl: string): string {
	return pipe(
		source(sourceUrl),
		"meta_update name='Elevation' description='Elevation based on Mapterhorn' schema='dem/terrarium'",
	);
}

/**
 * Hillshading as transparent RGBA raster tiles, rendered the way MapLibre's
 * `hillshade` layer shades the DEM, to be laid over a basemap.
 *
 * Mapterhorn's PMTiles carry no tile schema, so `dem_hillshade` is told the
 * encoding.
 */
export function hillshadePipeline(sourceUrl: string): string {
	return pipe(
		source(sourceUrl),
		'dem_hillshade encoding=terrarium',
		'raster_format format=webp quality=70',
		"meta_update name='Hillshade' description='Hillshade based on Mapterhorn'",
	);
}

/**
 * The heights of the contour lines at each zoom level, as `zoom:minor/major`
 * in metres. They are `dem_contour`'s defaults up to zoom 14, written out so
 * that a new default in versatiles-rs doesn't change the tileset unnoticed.
 */
export const CONTOUR_INTERVALS = '4:1000/1000,9:500/1000,10:200/1000,12:100/500,13:50/250,14:20/100';

/** The highest zoom level of the contour lines. Mapterhorn's planet ends at 12. */
export const CONTOUR_LEVEL_MAX = 14;

/**
 * Contour lines as vector tiles: layer `contours`, with the height `ele` in
 * metres and `level` 1 for major lines, 0 for minor ones.
 *
 * `dem_overscale` creates the DEM tiles above zoom 12 that the planet lacks, so
 * that zoom 13 and 14 get their finer intervals instead of being enlarged.
 * Mapterhorn's PMTiles carry no tile schema, so it is told the encoding, and
 * its output says what it holds.
 */
export function contourPipeline(sourceUrl: string): string {
	return pipe(
		source(sourceUrl),
		`dem_overscale level_max=${CONTOUR_LEVEL_MAX} encoding=terrarium`,
		`dem_contour intervals='${CONTOUR_INTERVALS}'`,
		"meta_update name='Contour lines' description='Contour lines based on Mapterhorn'",
	);
}

interface CheckResult {
	ok: boolean;
	problems?: { message: string; path: number[]; property?: string }[];
	error?: unknown;
}

/**
 * What is wrong with a pipeline, without reading any data: unknown operations
 * or parameters and unparsable values. Empty when the pipeline is valid.
 */
export function pipelineProblems(vpl: string): string[] {
	const result = JSON.parse(checkVpl(vpl)) as CheckResult;
	if (!result.ok) return [`VPL does not parse: ${JSON.stringify(result.error)}`];
	return (result.problems ?? []).map(({ message, path, property }) => {
		const where = `step ${path.map((i) => i + 1).join('.')}${property ? `, ${property}` : ''}`;
		return `${where}: ${message}`;
	});
}
