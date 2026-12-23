import { describe, it, expect } from 'vitest';
import { contourPipeline, elevationPipeline, hillshadePipeline, pipelineProblems } from './pipelines.js';

const URL = 'https://example.com/a.pmtiles';

describe('elevationPipeline', () => {
	it('reads the source and only updates its metadata', () => {
		expect(elevationPipeline(URL)).toBe(
			[
				"from_container filename='https://example.com/a.pmtiles'",
				"| meta_update name='Elevation' description='Elevation based on Mapterhorn' schema='dem/terrarium'",
			].join('\n'),
		);
	});
});

describe('hillshadePipeline', () => {
	it('shades the terrarium DEM and encodes it as lossy AVIF', () => {
		expect(hillshadePipeline(URL)).toBe(
			[
				"from_container filename='https://example.com/a.pmtiles'",
				'| dem_hillshade encoding=terrarium',
				'| raster_format format=avif quality=50 effort=50',
				'| meta_update name=\'Hillshade\' description=\'Hillshade based on Mapterhorn\' attribution=\'<a href="https://mapterhorn.com/attribution">© Mapterhorn</a> · <a href="https://versatiles.org/sources/">VersaTiles sources</a>\' tilejson_update=\'{"type":"overlay"}\'',
			].join('\n'),
		);
	});
});

describe('contourPipeline', () => {
	it('overscales the terrarium DEM to zoom 13 and draws contour lines with fixed intervals', () => {
		expect(contourPipeline(URL)).toBe(
			[
				"from_container filename='https://example.com/a.pmtiles'",
				'| dem_overscale level_max=13 encoding=terrarium',
				"| dem_contour intervals='4:1000/1000,9:500/1000,10:200/1000,12:100/500,13:50/250'",
				'| meta_update name=\'Contour lines\' description=\'Contour lines based on Mapterhorn\' attribution=\'<a href="https://mapterhorn.com/attribution">© Mapterhorn</a> · <a href="https://versatiles.org/sources/">VersaTiles sources</a>\' tilejson_update=\'{"type":"overlay"}\'',
			].join('\n'),
		);
	});
});

describe('pipelineProblems', () => {
	it.each([
		['elevation', elevationPipeline],
		['hillshade', hillshadePipeline],
		['contours', contourPipeline],
	])('finds nothing wrong with the %s pipeline', (_, pipeline) => {
		expect(pipelineProblems(pipeline(URL))).toEqual([]);
	});

	it('names the step and property of an unknown parameter', () => {
		const problems = pipelineProblems(`from_container filename='${URL}' | dem_hillshade nonsense=1`);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toMatch(/^step 2, nonsense: /);
	});

	it('reports VPL that does not parse', () => {
		expect(pipelineProblems('from_container filename=')[0]).toMatch(/^VPL does not parse/);
	});
});
