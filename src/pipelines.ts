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
 * The credit of the tilesets we compute from the DEM: Mapterhorn's list of its
 * sources, and our own list. The separator is the one versatiles-rs uses when
 * it merges attributions.
 */
export const DERIVED_ATTRIBUTION =
	'<a href="https://mapterhorn.com/attribution">© Mapterhorn</a> · <a href="https://versatiles.org/sources/">VersaTiles sources</a>';

/**
 * Set the metadata of a tileset that is laid over a basemap. Without
 * `type: overlay`, a conversion to MBTiles would label it a `baselayer`.
 */
function overlayMeta(name: string, description: string): string {
	return `meta_update name='${name}' description='${description}' attribution='${DERIVED_ATTRIBUTION}' tilejson_update='{"type":"overlay"}'`;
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
		'raster_format format=avif quality=50 effort=50',
		overlayMeta('Hillshade', 'Hillshade based on Mapterhorn'),
	);
}

/**
 * The heights of the contour lines at each zoom level, as `zoom:minor/major`
 * in metres. They are `dem_contour`'s defaults up to zoom 13, written out so
 * that a new default in versatiles-rs doesn't change the tileset unnoticed.
 */
export const CONTOUR_INTERVALS = '4:1000/1000,9:500/1000,10:200/1000,12:100/500,13:50/250';

/** The highest zoom level of the contour lines. Mapterhorn's planet ends at 12. */
export const CONTOUR_LEVEL_MAX = 13;

/**
 * Contour lines as vector tiles: layer `contours`, with the height `ele` in
 * metres and `level` 1 for major lines, 0 for minor ones.
 *
 * `dem_overscale` creates the DEM tiles for zoom 13 that the planet lacks, so
 * that zoom 13 gets its finer intervals instead of being enlarged.
 * Mapterhorn's PMTiles carry no tile schema, so it is told the encoding, and
 * its output says what it holds.
 */
export function contourPipeline(sourceUrl: string): string {
	return pipe(
		source(sourceUrl),
		`dem_overscale level_max=${CONTOUR_LEVEL_MAX} encoding=terrarium`,
		`dem_contour intervals='${CONTOUR_INTERVALS}'`,
		overlayMeta('Contour lines', 'Contour lines based on Mapterhorn'),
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
