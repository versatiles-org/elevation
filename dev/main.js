import { Map, NavigationControl, ScaleControl } from '/maplibre/maplibre-gl.mjs';

const BASEMAP_STYLE = 'https://tiles.versatiles.org/assets/styles/colorful/style.json';

// Both raster containers are 512px tiles up to Mapterhorn's highest zoom level.
const TILE_SIZE = 512;
const MAX_ZOOM = 12;

// The contour lines start at zoom 4 and end at 13, as in `contourPipeline`.
const CONTOUR_MIN_ZOOM = 4;
const CONTOUR_MAX_ZOOM = 13;

// Lines and height labels as the README shows them: neutral over a coloured
// basemap, labels on major lines only, readable on tilted 3D maps.
const CONTOUR_LAYERS = [
	{
		id: 'contour-lines',
		type: 'line',
		source: 'contours',
		'source-layer': 'contours',
		paint: {
			'line-color': '#000000',
			'line-opacity': ['case', ['>=', ['get', 'level'], 1], 0.45, 0.25],
			'line-width': ['case', ['>=', ['get', 'level'], 1], 1.1, 0.6],
		},
	},
	{
		id: 'contour-labels',
		type: 'symbol',
		source: 'contours',
		'source-layer': 'contours',
		filter: ['>=', ['get', 'level'], 1],
		layout: {
			'symbol-placement': 'line',
			'symbol-spacing': ['step', ['zoom'], 100, 13, 250],
			'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'],
			'text-font': ['noto_sans_regular'],
			'text-max-angle': 40,
			'text-padding': 20,
			'text-pitch-alignment': 'viewport',
			'text-size': 11,
		},
		paint: { 'text-color': '#333333', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
	},
];

const tiles = (name) => [`${location.origin}/tiles/${name}/{z}/{x}/{y}`];

const map = new Map({
	container: 'map',
	style: BASEMAP_STYLE,
	center: [9.5, 46.5],
	zoom: 7,
	hash: true,
	maxPitch: 85,
});
map.addControl(new NavigationControl({ visualizePitch: true }));
map.addControl(new ScaleControl());

map.on('load', () => {
	const basemapLayers = map.getStyle().layers.map((layer) => layer.id);
	// Lay the shading over the ground but under roads' labels and place names.
	const firstSymbol = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;

	map.addSource('hillshade', { type: 'raster', tiles: tiles('hillshade'), tileSize: TILE_SIZE, maxzoom: MAX_ZOOM });
	map.addLayer({ id: 'hillshade', type: 'raster', source: 'hillshade' }, firstSymbol);

	// MapLibre recommends separate sources for its hillshade and for terrain.
	const dem = {
		type: 'raster-dem',
		encoding: 'terrarium',
		tiles: tiles('elevation'),
		tileSize: TILE_SIZE,
		maxzoom: MAX_ZOOM,
	};
	map.addSource('elevation-hillshade', dem);
	map.addSource('elevation-terrain', dem);
	map.addLayer(
		{ id: 'native', type: 'hillshade', source: 'elevation-hillshade', layout: { visibility: 'none' } },
		firstSymbol,
	);

	map.addSource('contours', {
		type: 'vector',
		tiles: tiles('contours'),
		minzoom: CONTOUR_MIN_ZOOM,
		maxzoom: CONTOUR_MAX_ZOOM,
	});
	// The lines lie on the ground like the shading; the labels go on top.
	map.addLayer(CONTOUR_LAYERS[0], firstSymbol);
	map.addLayer(CONTOUR_LAYERS[1]);

	const panel = document.getElementById('panel');
	const apply = () => {
		const on = (name) => panel.elements.namedItem(name).checked;
		const visibility = (visible) => (visible ? 'visible' : 'none');
		for (const id of basemapLayers) map.setLayoutProperty(id, 'visibility', visibility(on('basemap')));
		map.setLayoutProperty('hillshade', 'visibility', visibility(on('hillshade')));
		map.setLayoutProperty('native', 'visibility', visibility(on('native')));
		for (const { id } of CONTOUR_LAYERS) map.setLayoutProperty(id, 'visibility', visibility(on('contours')));
		map.setTerrain(on('terrain') ? { source: 'elevation-terrain', exaggeration: 1 } : null);
	};
	panel.addEventListener('change', apply);
	apply();
});
