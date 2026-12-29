/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@douyinfe/semi-ui-19';
import { IconFullScreenStroked, IconShrinkScreenStroked } from '@douyinfe/semi-icons';
import maplibregl, { createMap } from './maplibre.js';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';
import { addDrawingControl, fixMapboxDrawCompatibility, setupAreaFilterEventListeners } from './MapDrawingExtension.js';
import { getBoundsFromCoords } from '../../views/listings/mapUtils.js';
import {
  applyBuildingsLayer,
  applyTransitLayers,
  OPENFREEMAP_GLYPHS_URL,
  OPENFREEMAP_SOURCE_ID,
  TRANSIT_STOPS_LAYER_ID,
} from './overlayLayers.js';
import { applyDarkBasemapPaint } from './darkBasemapPaint.js';
import { ensureTransitIcons } from './transitIcons.js';
import { boundsForCountries, DEFAULT_COUNTRIES } from './countryBounds.js';
import { MARKER_COLORS } from './markerColors.js';
import { keepPopupInView, mountPopupNode } from './popupContent.jsx';
import DeparturesBoard from '../transit/DeparturesBoard.jsx';
import {
  applyTaxLayer,
  applySchoolLayer,
  applyGroceryLayer,
  applyJobsAreaLayer,
  applyJobsPointLayer,
  applyKommuneOutlines,
  TAX_FILL_LAYER_ID,
  SCHOOL_LAYER_ID,
  GROCERY_LAYER_ID,
  JOBS_FILL_LAYER_ID,
  JOBS_POINT_LAYER_ID,
} from './regionalDataLayers.js';
import {
  fetchTaxChoropleth,
  fetchSchoolLayer,
  fetchGroceryLayer,
  fetchJobsLayer,
} from '../../services/regionalData/regionalData.js';
import {
  buildTaxPopupHtml,
  buildSchoolPopupHtml,
  buildGroceryPopupHtml,
  buildJobsAreaPopupHtml,
  buildJobPostingPopupHtml,
} from './regionalPopups.js';
import {
  DEFAULT_GROCERY_FILTERS,
  countByChain,
  filterStores,
  loadGroceryFilters,
  sanitizeGroceryFilters,
  saveGroceryFilters,
} from './groceryFilters.js';
import { PHONE_BREAKPOINT, useScreenWidth } from '../../hooks/screenWidth.js';
import DenmarkPanel from './DenmarkPanel.jsx';
import {
  DEFAULT_SCHOOL_FILTERS,
  filterSchools,
  loadSchoolFilters,
  sanitizeSchoolFilters,
  saveSchoolFilters,
} from './schoolFilters.js';
import { useControllableState } from '../../hooks/useControllableState.js';
import { useSelector } from '../../services/state/store.js';
import { useTranslation } from '../../services/i18n/i18n.jsx';
import { normalizeTheme } from '../../services/theme/theme.js';
import MapControls from './MapControls.jsx';
import MapSearch from './MapSearch.jsx';
import './Map.less';

/**
 * How close the camera goes when the search finds an address.
 *
 * Closer than the 13 the job form's area search uses, and for a different job: there the point is
 * to frame a neighbourhood to draw an outline around, here it is to see which of the pins around
 * that address are which, so the listings have to be individually distinguishable.
 */
const SEARCH_RESULT_ZOOM = 15;

/**
 * Marks the expanded map on `<body>`. The app's scroll container is `.app__content`, not the body,
 * so the lock has to be expressed as a descendant rule rather than `overflow: hidden` here.
 */
const EXPANDED_BODY_CLASS = 'fredy-map-expanded';

/** The light vector basemap. Unchanged: this is what the light theme has always shown. */
const STANDARD_LIGHT = 'https://tiles.openfreemap.org/styles/bright';

/**
 * The dark vector basemap.
 *
 * OpenFreeMap's fork of dark-matter: background `rgb(12,12,12)`, a hair away from `@color-base`.
 * Fewer layers than `bright` - 47 against 119 - and the difference is real: no POIs, no bridge or
 * tunnel casings, buildings as one flat fill. What it keeps is water, land use, roads by class,
 * railways, street names, place names and boundaries, and the transit overlay supplies the stops
 * it does not.
 *
 * `fiord` was the other candidate and is richer at 60 layers, but its `#45516E` background is a
 * slate blue that would sit in a warm brown interface as a blue rectangle.
 */
const STANDARD_DARK = 'https://tiles.openfreemap.org/styles/dark';

/** The satellite basemap, raster imagery and therefore the same in both themes. */
const SATELLITE = {
  version: 8,
  // Raster tiles need no glyphs, but the transit overlay labels its stops with them - the
  // satellite imagery carries no names of its own.
  glyphs: OPENFREEMAP_GLYPHS_URL,
  sources: {
    'satellite-tiles': {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      attribution:
        'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
    },
    'satellite-labels': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      attribution: '© Esri',
    },
  },
  layers: [
    { id: 'satellite-tiles', type: 'raster', source: 'satellite-tiles', minzoom: 0, maxzoom: 19 },
    { id: 'satellite-labels', type: 'raster', source: 'satellite-labels', minzoom: 0, maxzoom: 19 },
  ],
};

/**
 * Whether the basemap on screen is a dark one.
 *
 * The one question three other decisions hang off: which style URL to load, which overlay paint to
 * use, and whether the canvas gets the dimmer. Satellite is bright in both themes, so it answers
 * no whatever the theme says.
 *
 * @param {'STANDARD'|'SATELLITE'} styleValue
 * @param {'light'|'dark'} theme
 * @returns {boolean}
 */
export function isDarkBasemap(styleValue, theme) {
  return styleValue === 'STANDARD' && theme === 'dark';
}

/**
 * The style the map is to load.
 *
 * @param {'STANDARD'|'SATELLITE'} styleValue
 * @param {'light'|'dark'} theme
 * @returns {string|object}
 */
export function basemapStyle(styleValue, theme) {
  if (styleValue === 'SATELLITE') return SATELLITE;
  return isDarkBasemap(styleValue, theme) ? STANDARD_DARK : STANDARD_LIGHT;
}

/** Center of Germany, the fallback view when a consumer has nothing better to show. */
const GERMANY_CENTER = [10.4515, 51.1657];

/**
 * The one map in the app.
 *
 * The basemap and overlay switches live here rather than at the call sites, so every map gains them
 * by being a map. A small embedded map shows only an expand button; expanding flips the same
 * instance into a fullscreen overlay via CSS and reveals the controls. Nothing is remounted on the
 * way, which is what lets the camera, the drawn polygon and the loaded tiles survive the trip.
 *
 * The three overlay props are optionally controlled: leave them out to let the map keep the state,
 * pass them to own it (see `useControllableState`). `onControlsChange` fires once per user action
 * with a patch, never once per changed field, because a controlled parent may be writing them into
 * something that cannot take two updates in a tick, such as the URL.
 *
 * @param {Object} props
 * @param {[number, number]} [props.initialCenter] - Constructor only; later changes are ignored.
 * @param {number} [props.initialZoom] - Constructor only.
 * @param {string[]} [props.countries] - ISO 3166-1 alpha-2 codes the map should cover. `maxBounds`
 *   is the union of their boxes; unlike the two above this one is live, because the job form
 *   changes it as providers are ticked. Defaults to Germany.
 * @param {'STANDARD'|'SATELLITE'} [props.style] - Controlled basemap.
 * @param {boolean} [props.show3dBuildings] - Controlled 3D buildings overlay.
 * @param {boolean} [props.showTransit] - Controlled public transport overlay.
 * @param {boolean} [props.taxLayer] - Controlled Denmark kommune tax choropleth. Offered only while
 *   `countries` includes `dk`; fetched (and cached for the life of this map instance) the first time
 *   it is switched on.
 * @param {boolean} [props.schoolLayer] - Controlled Denmark school grades/inclusion overlay. Same
 *   Denmark scoping as `taxLayer`; disabled in `MapControls` with an explanatory tooltip when the
 *   server has no `UDDANNELSESSTATISTIK_API_KEY` configured.
 * @param {boolean} [props.groceryLayer] - Controlled Denmark supermarket overlay. Same Denmark scoping
 *   as `taxLayer`; nothing is fetched until it is first switched on.
 * @param {{outlines: Object, labels: Object}|null} [props.kommuneOutlines] - Boundaries and names to
 *   draw, as `/api/regional-data/dk/kommuner` answers them.
 * @param {boolean} [props.jobsLayer] - Controlled Denmark jobs-by-kommune shading (ernæringsassistent
 *   adverts per kommune). Same Denmark scoping as `taxLayer`; fetched the first time this or
 *   `jobsPoints` is switched on.
 * @param {boolean} [props.jobsPoints] - Controlled Denmark job dots, one per advert and place.
 * @param {'STANDARD'|'SATELLITE'} [props.defaultStyle]
 * @param {boolean} [props.defaultShow3dBuildings]
 * @param {boolean} [props.defaultShowTransit]
 * @param {boolean} [props.defaultTaxLayer]
 * @param {boolean} [props.defaultSchoolLayer]
 * @param {boolean} [props.defaultGroceryLayer]
 * @param {boolean} [props.defaultJobsLayer]
 * @param {boolean} [props.defaultJobsPoints]
 * @param {(patch: Object) => void} [props.onControlsChange]
 * @param {'expanded'|'always'|'never'} [props.controlsMode] - When to show the controls panel.
 * @param {boolean} [props.searchable] - Show the address search in the top right corner. Off by
 *   default: a map showing one listing has nothing to search for, and the job form's area filter
 *   brings its own box scoped to the providers ticked in it.
 * @param {import('react').ReactNode} [props.transitExtra] - Extra row under the transit switch.
 * @param {boolean} [props.expanded] - Controlled expansion.
 * @param {boolean} [props.defaultExpanded]
 * @param {(expanded: boolean) => void} [props.onExpandedChange]
 * @param {boolean} [props.showExpandButton]
 * @param {boolean} [props.cooperativeGestures] - Require ctrl/two fingers while embedded. Lifted
 *   automatically while expanded, where the map is the only thing on screen to scroll.
 * @param {boolean} [props.pickMode] - Let the user drop a single draggable pin. Not combinable with
 *   `enableDrawing`; no call site needs both and the two would fight over the click.
 * @param {(coords: {lat: number, lng: number}) => void} [props.onPick]
 * @param {(map: Object) => void} [props.onMapReady]
 * @param {boolean} [props.enableDrawing]
 * @param {Object} [props.initialSpatialFilter]
 * @param {Function} [props.onDrawingChange]
 * @param {boolean} [props.controlsInPanels] Render the basemap controls inside the `panels` slot
 *   instead of as a box of their own. The view is then responsible for the panel around them, and
 *   `panels` becomes a function receiving the controls and the expand button - the button too,
 *   because a view that owns the panel owns where its heading is, and that is where the button
 *   belongs rather than floating above the box.
 * @param {import('react').ReactNode|((controls: import('react').ReactNode, expandButton: import('react').ReactNode) => import('react').ReactNode)} [props.panels] -
 *   Extra boxes for the top right column, below the map's own controls. For view-specific filters
 *   that belong with the map. A function when `controlsInPanels` is set, see above.
 * @param {import('react').ReactNode} [props.children] - Freely positioned overlay UI, rendered
 *   inside the shell so it travels into the fullscreen overlay without a portal.
 */
export default function Map({
  initialCenter = GERMANY_CENTER,
  initialZoom = 4,
  countries = DEFAULT_COUNTRIES,
  style,
  show3dBuildings,
  showTransit,
  taxLayer,
  schoolLayer,
  groceryLayer,
  jobsLayer,
  jobsPoints,
  kommuneOutlines = null,
  defaultStyle = 'STANDARD',
  defaultShow3dBuildings = false,
  defaultShowTransit = false,
  defaultTaxLayer = false,
  defaultSchoolLayer = false,
  defaultGroceryLayer = false,
  defaultJobsLayer = false,
  defaultJobsPoints = false,
  onControlsChange = null,
  controlsMode = 'expanded',
  controlsInPanels = false,
  searchable = false,
  transitExtra = null,
  expanded,
  defaultExpanded = false,
  onExpandedChange = null,
  showExpandButton = true,
  cooperativeGestures = false,
  pickMode = false,
  onPick = null,
  onMapReady = null,
  enableDrawing = false,
  initialSpatialFilter = null,
  onDrawingChange = null,
  panels = null,
  children = null,
}) {
  const t = useTranslation();
  // Read here rather than passed in: departure boards are part of what the transit overlay *is*,
  // so every map that shows stops shows them, and the hover preference follows the user around.
  const userSettings = useSelector((state) => state.userSettings.settings);
  const language = userSettings?.language ?? 'en';
  const transitHoverPopups = userSettings?.transit_hover_popups === true;
  // The same source of truth App.jsx paints the document from, so the map can never disagree with
  // the interface around it. A setting, not a media query: the user picked this.
  const theme = normalizeTheme(useSelector((state) => state.userSettings.settings.theme));
  const shellRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const drawRef = useRef(null);
  const hasFittedToInitialAreaRef = useRef(false);
  const isInitialStyleRef = useRef(true);
  const focusBeforeExpandRef = useRef(null);

  const [styleValue, setStyleValue] = useControllableState(style, defaultStyle);
  const [buildingsValue, setBuildingsValue] = useControllableState(show3dBuildings, defaultShow3dBuildings);
  const [transitValue, setTransitValue] = useControllableState(showTransit, defaultShowTransit);
  const [taxLayerValue, setTaxLayerValue] = useControllableState(taxLayer, defaultTaxLayer);
  const [schoolLayerValue, setSchoolLayerValue] = useControllableState(schoolLayer, defaultSchoolLayer);
  const [groceryLayerValue, setGroceryLayerValue] = useControllableState(groceryLayer, defaultGroceryLayer);
  const [jobsLayerValue, setJobsLayerValue] = useControllableState(jobsLayer, defaultJobsLayer);
  const [jobsPointsValue, setJobsPointsValue] = useControllableState(jobsPoints, defaultJobsPoints);
  const [isExpanded, setIsExpanded] = useControllableState(expanded, defaultExpanded);
  /** Set once the browser turned the map down for want of WebGL2, see `createMap`. */
  const [unavailable, setUnavailable] = useState(false);

  // Whether this map is showing a Danish context at all - the same `countries` union the job form
  // and the geocoder already scope DK-only behaviour by (see `lib/types/providerConfig.js`'s
  // `countries` field). The two regional layers are offered, fetched and rendered only when this is
  // true, so a map with no Danish job in scope never pays for either.
  const isDenmarkScoped = useMemo(() => countries.some((code) => String(code).toLowerCase() === 'dk'), [countries]);
  const screenWidth = useScreenWidth();

  /** @type {import('react').MutableRefObject<{type: string, features: Array<Object>}|null>} */
  const taxDataRef = useRef(null);
  /** Fetched once per mount so `MapControls` can disable the school switch before it is ever touched. */
  const [schoolLayerData, setSchoolLayerData] = useState(null);

  /** What the school switch should say: still asking, fine, no key on the server, or a failed fetch. */
  const schoolLayerStatus =
    schoolLayerData == null
      ? 'loading'
      : schoolLayerData.failed
        ? 'error'
        : schoolLayerData.available
          ? 'ready'
          : 'no-key';

  // What the school panel narrows the markers by. Remembered in the browser, not the URL: it is a
  // preference of whoever is looking, and a shared link should open with everything showing.
  const [schoolFilters, setSchoolFilters] = useState(loadSchoolFilters);
  const updateSchoolFilters = useCallback((patch) => {
    setSchoolFilters((previous) => {
      const next = sanitizeSchoolFilters({ ...previous, ...patch });
      saveSchoolFilters(next);
      return next;
    });
  }, []);
  const resetSchoolFilters = useCallback(() => {
    saveSchoolFilters(DEFAULT_SCHOOL_FILTERS);
    setSchoolFilters(sanitizeSchoolFilters(DEFAULT_SCHOOL_FILTERS));
  }, []);
  const filteredSchools = useMemo(
    () => filterSchools(schoolLayerData?.schools, schoolFilters),
    [schoolLayerData, schoolFilters],
  );

  // The supermarkets are fetched the first time the layer is switched on rather than on mount: the
  // server may have to ask OpenStreetMap for the whole country, which can take the better part of a
  // minute, and a map that never uses the layer should not trigger it.
  const [groceryLayerData, setGroceryLayerData] = useState(null);
  const [groceryLoading, setGroceryLoading] = useState(false);
  const groceryStatus = groceryLayerData?.failed
    ? 'error'
    : groceryLayerData != null
      ? 'ready'
      : groceryLoading
        ? 'loading'
        : 'idle';

  const [groceryFilters, setGroceryFilters] = useState(loadGroceryFilters);
  const updateGroceryFilters = useCallback((patch) => {
    setGroceryFilters((previous) => {
      const next = sanitizeGroceryFilters({ ...previous, ...patch });
      saveGroceryFilters(next);
      return next;
    });
  }, []);
  const resetGroceryFilters = useCallback(() => {
    saveGroceryFilters(DEFAULT_GROCERY_FILTERS);
    setGroceryFilters(sanitizeGroceryFilters(DEFAULT_GROCERY_FILTERS));
  }, []);
  const filteredStores = useMemo(
    () => filterStores(groceryLayerData?.stores, groceryFilters),
    [groceryLayerData, groceryFilters],
  );
  const groceryCounts = useMemo(() => countByChain(groceryLayerData?.stores), [groceryLayerData]);

  // The jobs are fetched the first time either of the two jobs switches is turned on: the server may
  // have to read Jobindex first, which takes about a minute, and a map that never uses the layer should
  // not trigger it. Both switches draw on the one answer.
  const [jobsData, setJobsData] = useState(null);
  const [jobsLoading, setJobsLoading] = useState(false);
  const jobsStatus = jobsData?.failed ? 'error' : jobsData != null ? 'ready' : jobsLoading ? 'loading' : 'idle';
  const jobsKommuneCount = useMemo(
    () => (jobsData?.choropleth?.features ?? []).filter((f) => f.properties.count > 0).length,
    [jobsData],
  );

  /**
   * The single entry point for control changes, so a controlled parent is told once per action.
   */
  const applyControls = (patch) => {
    // Satellite is raster imagery with no building footprints to extrude, so the two cannot both
    // be on. Coupling them here keeps every consumer from having to know that.
    const next = patch.style === 'SATELLITE' ? { ...patch, show3dBuildings: false } : patch;
    if ('style' in next) setStyleValue(next.style);
    if ('show3dBuildings' in next) setBuildingsValue(next.show3dBuildings);
    if ('showTransit' in next) setTransitValue(next.showTransit);
    if ('taxLayer' in next) setTaxLayerValue(next.taxLayer);
    if ('schoolLayer' in next) setSchoolLayerValue(next.schoolLayer);
    if ('groceryLayer' in next) setGroceryLayerValue(next.groceryLayer);
    if ('jobsLayer' in next) setJobsLayerValue(next.jobsLayer);
    if ('jobsPoints' in next) setJobsPointsValue(next.jobsPoints);
    onControlsChange?.(next);
  };

  const setExpanded = useCallback(
    (next) => {
      setIsExpanded(next);
      onExpandedChange?.(next);
    },
    [setIsExpanded, onExpandedChange],
  );

  /*
   * The pin marking what the search found. One marker, moved rather than multiplied, the same way
   * `pickMode` handles its own - and in the colour `MARKER_COLORS` already reserves for a pin the
   * user put there, which is what this is.
   *
   * Not in the legend, deliberately. The legend explains the colours a map is showing on its own;
   * this pin is the answer to a question asked seconds ago and goes away with the search term.
   */
  const searchMarkerRef = useRef(null);

  const clearSearchResult = useCallback(() => {
    searchMarkerRef.current?.remove();
    searchMarkerRef.current = null;
  }, []);

  const locateSearchResult = useCallback(
    ({ lat, lng }, label) => {
      const mapInstance = mapRef.current;
      if (!mapInstance) return;

      clearSearchResult();
      const marker = new maplibregl.Marker({ color: MARKER_COLORS.pick }).setLngLat([lng, lat]).addTo(mapInstance);
      // A marker takes no title of its own, and the address is worth keeping within reach: the
      // search field shows what was typed, this says what was actually found.
      marker.getElement().title = label;
      searchMarkerRef.current = marker;

      mapInstance.flyTo({ center: [lng, lat], zoom: SEARCH_RESULT_ZOOM });
    },
    [clearSearchResult],
  );

  // The marker belongs to this map instance, so it goes when the map does. `map.remove()` in the
  // constructor's cleanup would take it anyway; this keeps it from outliving a `searchable` that
  // was switched off.
  useEffect(() => clearSearchResult, [clearSearchResult]);

  // Initialize map - ONLY when container changes, never reinitialize
  useEffect(() => {
    if (mapRef.current) return; // Map already exists, don't reinitialize

    const mapInstance = createMap({
      container: mapContainerRef.current,
      style: basemapStyle(styleValue, theme),
      center: initialCenter,
      zoom: initialZoom,
      maxBounds: boundsForCountries(countries),
      antialias: true,
      cooperativeGestures,
    });
    // No WebGL2. Every effect below already does nothing without a map, so all that is left is to
    // say so where the map would have been, and the page around it keeps working.
    if (!mapInstance) {
      setUnavailable(true);
      return undefined;
    }
    mapRef.current = mapInstance;

    // Left, because the panels now live in the top right corner and a zoom button hiding behind
    // them helps nobody. Where drawing is enabled MapLibre simply stacks these below its tools.
    mapRef.current.addControl(
      new maplibregl.NavigationControl({
        showCompass: true,
        visualizePitch: true,
        visualizeRoll: true,
      }),
      'top-left',
    );

    mapRef.current.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: {
          enableHighAccuracy: true,
        },
        trackUserLocation: true,
      }),
      'top-left',
    );

    // Initialize drawing extension only if enabled
    if (enableDrawing) {
      fixMapboxDrawCompatibility();
      drawRef.current = addDrawingControl(mapRef.current);
    }

    // Call onMapReady callback if provided
    if (onMapReady) {
      onMapReady(mapRef.current);
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [mapContainerRef]); // ONLY depend on mapContainerRef - nothing else!

  // The countries in scope can change while the map is up - the job form re-derives them as
  // providers are ticked - and the map is deliberately never remounted, so the new box has to be
  // pushed onto the live instance. Keeping the camera where it is: MapLibre clamps it into the new
  // bounds by itself if it now sits outside them.
  useEffect(() => {
    if (!mapRef.current) return;
    mapRef.current.setMaxBounds(boundsForCountries(countries));
  }, [countries]);

  // Load spatial filter and setup area filter event listeners
  useEffect(() => {
    if (!mapRef.current || !drawRef.current || !enableDrawing) return;

    // Load initial spatial filter if provided
    if (initialSpatialFilter) {
      try {
        drawRef.current.set(initialSpatialFilter);
      } catch (error) {
        console.error('Error loading spatial filter:', error);
      }

      if (!hasFittedToInitialAreaRef.current) {
        const coords = initialSpatialFilter.features.flatMap((feature) =>
          feature.geometry?.type === 'Polygon' ? feature.geometry.coordinates.flat() : [],
        );
        const bounds = getBoundsFromCoords(coords);
        if (bounds) {
          mapRef.current.fitBounds(bounds, { padding: 50, maxZoom: 15, duration: 0 });
          hasFittedToInitialAreaRef.current = true;
        }
      }
    } else {
      // The filter was taken back to "no area" from outside - the job form's Discard. Without this
      // the shape stayed on the map, and the next one drawn was saved together with it, because
      // `draw.getAll()` still held both.
      try {
        drawRef.current.deleteAll();
      } catch (error) {
        console.error('Error clearing spatial filter:', error);
      }
    }

    // Setup drawing event listeners
    return setupAreaFilterEventListeners(mapRef.current, drawRef.current, onDrawingChange);
  }, [initialSpatialFilter, onDrawingChange, enableDrawing]);

  // Handle style changes
  useEffect(() => {
    if (!mapRef.current) return;

    // The map constructor already applied the initial style. Calling setStyle() again on mount
    // starts a second, racing style load that finishes later and wipes every custom source/layer
    // added in the meantime (3D buildings, distance circles), so skip the very first run.
    if (isInitialStyleRef.current) {
      isInitialStyleRef.current = false;
      return;
    }

    mapRef.current.setStyle(basemapStyle(styleValue, theme));
  }, [styleValue, theme]);

  // Which of the two overlay colour sets applies. Derived from the basemap rather than the theme:
  // satellite imagery is bright in both themes and keeps the light one.
  const isDark = isDarkBasemap(styleValue, theme);
  const paintVariant = isDark ? 'dark' : 'light';

  // The dark basemap's own background and labels, which the style ships too dark to read against
  // itself. Same `styledata` signal as the overlays and for the same reason: `setStyle()` reloads
  // the style from source and drops every paint change with it.
  useEffect(() => {
    if (!mapRef.current) return undefined;

    const onStyleData = () => {
      if (mapRef.current) applyDarkBasemapPaint(mapRef.current, isDark, OPENFREEMAP_SOURCE_ID);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [isDark, styleValue]);

  // Handle 3D buildings layer
  //
  // The style is not ready on mount, and `setStyle()` (see the effect above) drops every custom
  // source/layer and reloads asynchronously, so the layers have to be (re)applied whenever a style
  // finishes loading. `styledata` is the right signal for that: `isStyleLoaded()` is a stricter
  // condition than what `addSource`/`addLayer` actually need (it also waits for every source to
  // load its tiles) and right after a `setStyle()` call it still reports the outgoing style.
  // The listener stays attached for the lifetime of the effect, and the `apply*` helpers are
  // idempotent. The same pattern applies to the transit overlay below.
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = () => {
      if (mapRef.current) applyBuildingsLayer(mapRef.current, buildingsValue, paintVariant);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [buildingsValue, styleValue, paintVariant]);

  // Handle public transport layer
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = async () => {
      const mapInstance = mapRef.current;
      if (!mapInstance) return;

      // The stop icons are custom images and a style load drops them, so they have to be back
      // before the layer that references them is added - otherwise MapLibre draws nothing and
      // complains about a missing image.
      if (transitValue) {
        await ensureTransitIcons(mapInstance);
        // The map may have been torn down or restyled while the icons were being rasterised.
        if (mapRef.current !== mapInstance) return;
      }

      applyTransitLayers(mapInstance, transitValue, paintVariant);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [transitValue, styleValue, paintVariant]);

  // Whether the Denmark school layer has anything to show, fetched once per mount rather than only
  // once the switch is touched: `MapControls` needs to know *before* that, to disable the switch
  // with an explanatory tooltip when the server has no STIL API key rather than offering one that
  // always turns itself back off empty. The response is cheap either way - with no key configured,
  // the backend never makes an upstream call at all (see `lib/services/regionalData/schoolClient.js`).
  useEffect(() => {
    if (!isDenmarkScoped) return;

    let cancelled = false;
    fetchSchoolLayer()
      .then((data) => {
        if (!cancelled) setSchoolLayerData(data);
      })
      .catch((error) => {
        // A network hiccup here must not be able to break the map; it leaves the switch disabled. It
        // is marked as an error rather than as "no key", which is a different thing to fix, and
        // logged, because this used to fail without a trace.
        console.error('Error fetching the Denmark school layer', error);
        if (!cancelled) setSchoolLayerData({ available: true, failed: true, schools: [], attribution: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [isDenmarkScoped]);

  // Fetch the supermarkets on first use. Once per mount, guarded by a ref rather than by the loading
  // state: with that state among the effect's dependencies, setting it re-ran the effect, whose
  // cleanup cancelled the request that had just been started - the answer was thrown away and the
  // panel stayed on "loading" for good. A failure is remembered as `failed` rather than retried on
  // every render; reloading the page is the retry, and the server caches a failure only briefly.
  const groceryRequested = useRef(false);
  useEffect(() => {
    if (!isDenmarkScoped || !groceryLayerValue) return;
    // Switching the layer on again after a failure is the retry.
    if (groceryRequested.current && groceryLayerData?.failed !== true) return;
    groceryRequested.current = true;

    setGroceryLayerData(null);
    setGroceryLoading(true);
    fetchGroceryLayer()
      .then((data) => setGroceryLayerData(data))
      .catch((error) => {
        console.error('Error fetching the Denmark supermarkets', error);
        setGroceryLayerData({ available: true, failed: true, stores: [], attribution: [] });
      })
      .finally(() => setGroceryLoading(false));
    // `groceryLayerData` is read only to tell a failure from a success when the layer is switched on;
    // it must not be a dependency, or its own arrival would start the next fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDenmarkScoped, groceryLayerValue]);

  // Fetch the jobs on first use, guarded by a ref for the same reason as the supermarkets above: the
  // loading state must not be a dependency, or setting it would cancel the request just started.
  // Switching a jobs switch on again after a failure is the retry.
  const jobsRequested = useRef(false);
  const jobsWanted = jobsLayerValue || jobsPointsValue;
  useEffect(() => {
    if (!isDenmarkScoped || !jobsWanted) return;
    if (jobsRequested.current && jobsData?.failed !== true) return;
    jobsRequested.current = true;

    setJobsData(null);
    setJobsLoading(true);
    fetchJobsLayer()
      .then((data) => setJobsData(data))
      .catch((error) => {
        console.error('Error fetching the Denmark jobs layer', error);
        setJobsData({
          available: true,
          failed: true,
          fetchedAt: null,
          total: 0,
          postings: [],
          choropleth: { type: 'FeatureCollection', features: [] },
          attribution: [],
        });
      })
      .finally(() => setJobsLoading(false));
    // `jobsData` is read only to tell a failure from a success when a switch is turned on; it must
    // not be a dependency, or its own arrival would start the next fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDenmarkScoped, jobsWanted]);

  // The boundary and name of the kommunes being filtered to
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = () => {
      if (!mapRef.current) return;
      applyKommuneOutlines(mapRef.current, kommuneOutlines, { dark: isDarkBasemap(styleValue, theme) });
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [kommuneOutlines, styleValue, theme]);

  // Handle Denmark jobs by kommune
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = () => {
      if (!mapRef.current) return;
      const show = jobsLayerValue && isDenmarkScoped && jobsStatus === 'ready';
      applyJobsAreaLayer(mapRef.current, show ? jobsData.choropleth : null);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [jobsLayerValue, styleValue, isDenmarkScoped, jobsData, jobsStatus]);

  // Handle Denmark job dots
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = () => {
      if (!mapRef.current) return;
      const show = jobsPointsValue && isDenmarkScoped && jobsStatus === 'ready';
      applyJobsPointLayer(mapRef.current, show ? jobsData.postings : null);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [jobsPointsValue, styleValue, isDenmarkScoped, jobsData, jobsStatus]);

  // Handle Denmark kommune tax choropleth
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = async () => {
      const mapInstance = mapRef.current;
      if (!mapInstance) return;

      if (!taxLayerValue || !isDenmarkScoped) {
        applyTaxLayer(mapInstance, null);
        return;
      }

      // Fetched once and kept for the life of this map instance - kommune polygons and tax rates
      // are already cached hard on the server (see `regionalDataService.js`), and re-fetching the
      // same national dataset on every toggle would only add latency the data never earns.
      if (taxDataRef.current == null) {
        try {
          taxDataRef.current = await fetchTaxChoropleth();
        } catch (error) {
          console.error('Error fetching the Denmark tax choropleth', error);
        }
        if (mapRef.current !== mapInstance) return;
      }

      applyTaxLayer(mapInstance, taxDataRef.current);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [taxLayerValue, styleValue, isDenmarkScoped]);

  // Handle Denmark school markers
  useEffect(() => {
    if (!mapRef.current) return;

    const onStyleData = () => {
      if (!mapRef.current) return;
      const show = schoolLayerValue && isDenmarkScoped && schoolLayerStatus === 'ready';
      applySchoolLayer(mapRef.current, show ? filteredSchools : null);
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [schoolLayerValue, styleValue, isDenmarkScoped, filteredSchools, schoolLayerStatus]);

  // Handle Denmark supermarket markers
  useEffect(() => {
    if (!mapRef.current) return;

    let stale = false;
    const onStyleData = () => {
      if (!mapRef.current) return;
      const show = groceryLayerValue && isDenmarkScoped && groceryStatus === 'ready';
      applyGroceryLayer(mapRef.current, show ? filteredStores : null, { shouldApply: () => !stale }).catch((error) =>
        console.error('Error drawing the supermarket pins', error),
      );
    };

    if (mapRef.current.isStyleLoaded()) {
      onStyleData();
    }

    mapRef.current.on('styledata', onStyleData);

    return () => {
      stale = true;
      mapRef.current?.off('styledata', onStyleData);
    };
  }, [groceryLayerValue, styleValue, isDenmarkScoped, filteredStores, groceryStatus]);

  // Popups for the regional layers. Plain `setHTML` rather than the React-mounted popups the
  // listing/transit markers use: the content is a few labelled figures and a link, nothing stateful
  // lives inside it, and MapLibre's own `closeOnClick` default is exactly the dismiss behaviour wanted.
  // The markup itself is built in regionalPopups.js, where everything external is escaped.
  useEffect(() => {
    if (!mapRef.current || !isDenmarkScoped) return undefined;

    const mapInstance = mapRef.current;
    const onTaxClick = (event) => {
      const feature = event.features?.[0];
      if (!feature) return;

      new maplibregl.Popup({ offset: 8 })
        .setLngLat(event.lngLat)
        .setHTML(buildTaxPopupHtml(feature.properties, t))
        .addTo(mapInstance);
    };

    const onSchoolClick = (event) => {
      const feature = event.features?.[0];
      if (!feature) return;

      new maplibregl.Popup({ offset: 8, maxWidth: '320px' })
        .setLngLat(event.lngLat)
        .setHTML(buildSchoolPopupHtml(feature.properties, t))
        .addTo(mapInstance);
    };

    const onGroceryClick = (event) => {
      const feature = event.features?.[0];
      if (!feature) return;

      new maplibregl.Popup({ offset: 8 })
        .setLngLat(event.lngLat)
        .setHTML(buildGroceryPopupHtml(feature.properties, t))
        .addTo(mapInstance);
    };

    const onJobsAreaClick = (event) => {
      // A dot lies on top of the shading: a click that hit one is for the dot, not for the kommune.
      if (
        mapInstance.getLayer(JOBS_POINT_LAYER_ID) &&
        mapInstance.queryRenderedFeatures(event.point, { layers: [JOBS_POINT_LAYER_ID] }).length > 0
      ) {
        return;
      }
      const feature = event.features?.[0];
      if (!feature) return;

      new maplibregl.Popup({ offset: 8 })
        .setLngLat(event.lngLat)
        .setHTML(buildJobsAreaPopupHtml(feature.properties, t))
        .addTo(mapInstance);
    };

    const onJobPointClick = (event) => {
      const feature = event.features?.[0];
      if (!feature) return;

      new maplibregl.Popup({ offset: 8, maxWidth: '300px' })
        .setLngLat(feature.geometry.coordinates)
        .setHTML(buildJobPostingPopupHtml(feature.properties, t))
        .addTo(mapInstance);
    };

    const showPointer = () => {
      mapInstance.getCanvas().style.cursor = 'pointer';
    };
    const clearPointer = () => {
      mapInstance.getCanvas().style.cursor = '';
    };

    mapInstance.on('click', TAX_FILL_LAYER_ID, onTaxClick);
    mapInstance.on('mouseenter', TAX_FILL_LAYER_ID, showPointer);
    mapInstance.on('mouseleave', TAX_FILL_LAYER_ID, clearPointer);
    mapInstance.on('click', SCHOOL_LAYER_ID, onSchoolClick);
    mapInstance.on('mouseenter', SCHOOL_LAYER_ID, showPointer);
    mapInstance.on('mouseleave', SCHOOL_LAYER_ID, clearPointer);
    mapInstance.on('click', GROCERY_LAYER_ID, onGroceryClick);
    mapInstance.on('mouseenter', GROCERY_LAYER_ID, showPointer);
    mapInstance.on('mouseleave', GROCERY_LAYER_ID, clearPointer);
    mapInstance.on('click', JOBS_FILL_LAYER_ID, onJobsAreaClick);
    mapInstance.on('mouseenter', JOBS_FILL_LAYER_ID, showPointer);
    mapInstance.on('mouseleave', JOBS_FILL_LAYER_ID, clearPointer);
    mapInstance.on('click', JOBS_POINT_LAYER_ID, onJobPointClick);
    mapInstance.on('mouseenter', JOBS_POINT_LAYER_ID, showPointer);
    mapInstance.on('mouseleave', JOBS_POINT_LAYER_ID, clearPointer);

    return () => {
      mapInstance.off('click', TAX_FILL_LAYER_ID, onTaxClick);
      mapInstance.off('mouseenter', TAX_FILL_LAYER_ID, showPointer);
      mapInstance.off('mouseleave', TAX_FILL_LAYER_ID, clearPointer);
      mapInstance.off('click', SCHOOL_LAYER_ID, onSchoolClick);
      mapInstance.off('mouseenter', SCHOOL_LAYER_ID, showPointer);
      mapInstance.off('mouseleave', SCHOOL_LAYER_ID, clearPointer);
      mapInstance.off('click', GROCERY_LAYER_ID, onGroceryClick);
      mapInstance.off('mouseenter', GROCERY_LAYER_ID, showPointer);
      mapInstance.off('mouseleave', GROCERY_LAYER_ID, clearPointer);
      mapInstance.off('click', JOBS_FILL_LAYER_ID, onJobsAreaClick);
      mapInstance.off('mouseenter', JOBS_FILL_LAYER_ID, showPointer);
      mapInstance.off('mouseleave', JOBS_FILL_LAYER_ID, clearPointer);
      mapInstance.off('click', JOBS_POINT_LAYER_ID, onJobPointClick);
      mapInstance.off('mouseenter', JOBS_POINT_LAYER_ID, showPointer);
      mapInstance.off('mouseleave', JOBS_POINT_LAYER_ID, clearPointer);
    };
  }, [isDenmarkScoped, t]);

  // Handle pitch for 3D
  useEffect(() => {
    if (!mapRef.current) return;
    mapRef.current.setPitch(buildingsValue ? 45 : 0);
  }, [buildingsValue]);

  // Clicking a stop of the transit overlay opens its departure board. Hovering does the same, but
  // only for someone who asked for it: boards opening under the pointer while panning across a
  // city full of stops is the sort of help nobody asked for, so it is off unless switched on.
  //
  // The stop icons come from the vector tiles and carry OpenStreetMap ids, which mean nothing to a
  // timetable - the backend resolves the stop from the coordinates and the name instead.
  useEffect(() => {
    // Nothing while a pin is being placed: that click belongs to the position, not to a timetable.
    if (!mapRef.current || !transitValue || pickMode) return undefined;

    const mapInstance = mapRef.current;
    /** @type {{popup: import('maplibre-gl').Popup, key: string}|null} */
    let open = null;
    let closeTimer = null;
    /** Set while a click is opening a board, so the same click cannot also close it. */
    let justOpened = false;

    const cancelClose = () => {
      clearTimeout(closeTimer);
      closeTimer = null;
    };

    const closeNow = () => {
      cancelClose();
      open?.popup.remove();
      open = null;
    };

    // A small grace period, so moving the pointer from the icon onto the popup does not close it.
    const scheduleClose = () => {
      cancelClose();
      closeTimer = setTimeout(closeNow, 250);
    };

    const openDepartures = (event) => {
      const feature = event.features?.[0];
      if (!feature) return;

      const [lng, lat] = feature.geometry.coordinates;
      const name = feature.properties?.name;
      const key = `${lng},${lat},${name ?? ''}`;

      cancelClose();
      if (open?.key === key) return; // already showing this stop
      closeNow();

      const container = document.createElement('div');
      container.className = 'map-popup-content map-popup-content--transit';
      const unmount = mountPopupNode(
        container,
        <DeparturesBoard lat={lat} lng={lng} name={name} showStopName limit={8} />,
        language,
      );

      const popup = new maplibregl.Popup({
        offset: 14,
        maxWidth: '300px',
        // On hover the popup follows the pointer and leaving the stop closes it, so a close button
        // would only be in the way. Opened by a click it stays put until something dismisses it,
        // and then the button is the obvious way out - alongside Escape and a click elsewhere.
        closeButton: !transitHoverPopups,
        // Handled below instead: MapLibre's own version closes on any map click, including the one
        // that just opened this popup.
        closeOnClick: false,
      })
        .setLngLat([lng, lat])
        .setDOMContent(container)
        .addTo(mapInstance);

      // Also reached by the popup's own close button, which closes it without going through
      // `closeNow` and would otherwise leave `open` pointing at a popup that is no longer there.
      popup.on('close', () => {
        unmount();
        if (open?.popup === popup) {
          open = null;
        }
      });
      keepPopupInView(mapInstance, popup);

      // The popup is part of the hover target: as long as the pointer is on it, it stays.
      const element = popup.getElement();
      element?.addEventListener('mouseenter', cancelClose);
      element?.addEventListener('mouseleave', scheduleClose);

      open = { popup, key };
      // Consumed by `closeOnMapClick`, which runs for this very same click.
      justOpened = event.type === 'click';
    };

    const showPointer = () => {
      mapInstance.getCanvas().style.cursor = 'pointer';
    };
    const clearPointer = () => {
      mapInstance.getCanvas().style.cursor = '';
    };
    const leaveStops = () => {
      clearPointer();
      scheduleClose();
    };

    // Anywhere on the map that is not another stop. The layer-specific handler above opens the
    // board and this one runs for the same click, so the stop it was just opened for has to be
    // excluded or the popup would close in the same breath as it appeared.
    //
    // Two guards rather than one, because getting this wrong makes the feature worse than it was:
    // the flag is set by the opener itself and cannot disagree with it, and the feature query
    // covers clicking straight from one stop to another.
    const closeOnMapClick = (event) => {
      if (justOpened) {
        justOpened = false;
        return;
      }
      if (open == null) return;
      const onAStop = mapInstance.queryRenderedFeatures(event.point, { layers: [TRANSIT_STOPS_LAYER_ID] });
      if (onAStop.length === 0) {
        closeNow();
      }
    };

    // Anywhere outside the map: the filter panel, the sidebar, the page around it. Canvas clicks
    // never reach this usefully - the target is always the canvas - which is what `closeOnMapClick`
    // is for.
    const closeOnOutsideClick = (event) => {
      if (open == null) return;
      const insidePopup = open.popup.getElement()?.contains(event.target);
      const insideMap = mapInstance.getContainer().contains(event.target);
      if (!insidePopup && !insideMap) {
        closeNow();
      }
    };

    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && open != null) {
        closeNow();
      }
    };

    mapInstance.on('click', TRANSIT_STOPS_LAYER_ID, openDepartures);
    mapInstance.on('mouseenter', TRANSIT_STOPS_LAYER_ID, showPointer);
    mapInstance.on('click', closeOnMapClick);
    document.addEventListener('click', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);

    if (transitHoverPopups) {
      // `mousemove` rather than `mouseenter`: moving from one stop straight onto the next one
      // stays inside the layer, so `mouseenter` would not fire again and the popup would show the
      // wrong stop. `openDepartures` returns early when it is already the right one.
      mapInstance.on('mousemove', TRANSIT_STOPS_LAYER_ID, openDepartures);
      mapInstance.on('mouseleave', TRANSIT_STOPS_LAYER_ID, leaveStops);
    } else {
      mapInstance.on('mouseleave', TRANSIT_STOPS_LAYER_ID, clearPointer);
    }

    return () => {
      mapInstance.off('click', TRANSIT_STOPS_LAYER_ID, openDepartures);
      mapInstance.off('mousemove', TRANSIT_STOPS_LAYER_ID, openDepartures);
      mapInstance.off('mouseenter', TRANSIT_STOPS_LAYER_ID, showPointer);
      mapInstance.off('mouseleave', TRANSIT_STOPS_LAYER_ID, leaveStops);
      mapInstance.off('mouseleave', TRANSIT_STOPS_LAYER_ID, clearPointer);
      mapInstance.off('click', closeOnMapClick);
      document.removeEventListener('click', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
      mapInstance.getCanvas().style.cursor = '';
      closeNow();
    };
    // `styleValue` because a style swap rebuilds the layer these handlers are bound to.
  }, [transitValue, transitHoverPopups, language, styleValue, pickMode]);

  // The canvas keeps the size it was measured at, so it has to be told the shell just changed size.
  // MapLibre watches the container itself (`trackResize`), but only every 50ms - long enough to see
  // the old canvas stretched across the new box. Two frames: one for the class to land, one for the
  // browser to lay the shell out again.
  useEffect(() => {
    if (!mapRef.current) return undefined;

    let inner = null;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => mapRef.current?.resize());
    });

    return () => {
      cancelAnimationFrame(outer);
      if (inner != null) cancelAnimationFrame(inner);
    };
  }, [isExpanded]);

  // Cooperative gestures exist to stop a small embedded map from swallowing the page scroll. Once
  // the map is the page, they are only in the way.
  useEffect(() => {
    if (!mapRef.current || !cooperativeGestures) return;
    if (isExpanded) mapRef.current.cooperativeGestures.disable();
    else mapRef.current.cooperativeGestures.enable();
  }, [isExpanded, cooperativeGestures]);

  // The scrollable element is the app shell, not the body, so the lock is a class the stylesheet
  // acts on. Cleanup runs on unmount too: navigating away while expanded must not leave the app
  // permanently unscrollable.
  useEffect(() => {
    if (!isExpanded) return undefined;

    document.body.classList.add(EXPANDED_BODY_CLASS);
    return () => document.body.classList.remove(EXPANDED_BODY_CLASS);
  }, [isExpanded]);

  useEffect(() => {
    if (!isExpanded || pickMode) return undefined;

    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      // An open popup owns the first Escape. Its own handler is registered by a child effect and
      // therefore runs before this one, but it cannot stop this listener from also firing, so the
      // map would collapse out from under the popup it was closing.
      if (shellRef.current?.querySelector('.maplibregl-popup')) return;
      setExpanded(false);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isExpanded, pickMode, setExpanded]);

  // Move focus into the overlay and hand it back on the way out. This is not a focus trap: Tab can
  // still walk out into the page behind, which is a known limitation rather than an oversight.
  useEffect(() => {
    if (isExpanded) {
      focusBeforeExpandRef.current = document.activeElement;
      // Queried rather than held in a ref: Semi's Button does not promise to forward one to the
      // underlying element, and all this needs is something focusable inside the overlay.
      shellRef.current?.querySelector('.map-shell__expand')?.focus();
      return;
    }
    if (focusBeforeExpandRef.current instanceof HTMLElement) {
      focusBeforeExpandRef.current.focus();
      focusBeforeExpandRef.current = null;
    }
  }, [isExpanded]);

  // Pin dropping: one marker, moved rather than multiplied, draggable for the last few metres.
  useEffect(() => {
    if (!mapRef.current || !pickMode) return undefined;

    const mapInstance = mapRef.current;
    let marker = null;

    const place = ({ lng, lat }) => {
      if (marker == null) {
        marker = new maplibregl.Marker({ color: MARKER_COLORS.pick, draggable: true })
          .setLngLat([lng, lat])
          .addTo(mapInstance);
        marker.on('dragend', () => {
          const position = marker.getLngLat();
          onPick?.({ lat: position.lat, lng: position.lng });
        });
      } else {
        marker.setLngLat([lng, lat]);
      }
      onPick?.({ lat, lng });
    };

    const onClick = (event) => place(event.lngLat);

    mapInstance.on('click', onClick);

    return () => {
      mapInstance.off('click', onClick);
      marker?.remove();
    };
  }, [pickMode, onPick]);

  // In the box the map would have filled, so the layout around it does not jump. Without the
  // controls, panels and overlays: each of them acts on a map, and there is none.
  if (unavailable) {
    return (
      <div className="map-shell">
        <div className="map-container map-unavailable" role="status">
          {t('map.unavailable')}
        </div>
      </div>
    );
  }

  const showControls = controlsMode === 'always' || (controlsMode === 'expanded' && isExpanded);

  // The same rows, without the box around them, for a view that pulls them into a panel of its
  // own. Handed to `panels` as its argument rather than rendered here, so the view decides where
  // between its own filters they go.
  const controlsNode =
    showControls && controlsInPanels ? (
      <MapControls
        style={styleValue}
        show3dBuildings={buildingsValue}
        showTransit={transitValue}
        onChange={applyControls}
        transitExtra={transitExtra}
        bare
      />
    ) : null;

  const expandButton = showExpandButton ? (
    <Button
      className="map-shell__expand"
      theme="borderless"
      type="tertiary"
      icon={isExpanded ? <IconShrinkScreenStroked /> : <IconFullScreenStroked />}
      aria-label={isExpanded ? t('map.collapse') : t('map.expand')}
      title={isExpanded ? t('map.collapse') : t('map.expand')}
      onClick={() => setExpanded(!isExpanded)}
    />
  ) : null;

  const shellClassName = [
    'map-shell',
    isExpanded ? 'map-shell--expanded' : '',
    pickMode ? 'map-shell--picking' : '',
    // Moves MapLibre's own top-left controls out from under the search box, see Map.less.
    searchable ? 'map-shell--searchable' : '',
    // One or the other, never neither: a bright basemap gets toned down, the dark one gets its
    // whole composite lifted off near-black. Both are canvas filters, see Map.less.
    isDark ? 'map-shell--lift' : 'map-shell--dim',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={shellRef}
      className={shellClassName}
      role={isExpanded ? 'dialog' : undefined}
      aria-modal={isExpanded ? 'true' : undefined}
      aria-label={isExpanded ? t('map.expandedLabel') : undefined}
    >
      <div ref={mapContainerRef} className="map-container" />

      {/* Top left, above MapLibre's own zoom and compass, which the stylesheet pushes down to make
          room. On the left because that is where a map search is looked for, and because the right
          hand column is a stack of boxes the search is not part of. */}
      {searchable && (
        <div className="map-shell__search">
          <MapSearch onLocate={locateSearchResult} onClear={clearSearchResult} />
        </div>
      )}

      {/* One column in the top right corner: the map's own controls and whatever the consumer
          adds - stacked as separate boxes rather than piled on top of each other. */}
      <div className="map-shell__ui">
        {/* Only where no panel took it. A view that builds its own panel gets the button as the
            second argument of `panels` and puts it where its own heading is. */}
        {!controlsInPanels && expandButton}

        {showControls && !controlsInPanels && (
          <MapControls
            style={styleValue}
            show3dBuildings={buildingsValue}
            showTransit={transitValue}
            onChange={applyControls}
            transitExtra={transitExtra}
          />
        )}

        {showControls && isDenmarkScoped && (
          <DenmarkPanel
            foldable={screenWidth < PHONE_BREAKPOINT}
            taxLayer={taxLayerValue}
            onTaxLayerChange={(value) => applyControls({ taxLayer: value })}
            status={schoolLayerStatus}
            enabled={schoolLayerValue}
            onEnabledChange={(value) => applyControls({ schoolLayer: value })}
            filters={schoolFilters}
            onFiltersChange={updateSchoolFilters}
            schools={schoolLayerData?.schools ?? []}
            shownCount={filteredSchools.length}
            onReset={resetSchoolFilters}
            groceries={{
              status: groceryStatus,
              enabled: groceryLayerValue,
              onEnabledChange: (value) => applyControls({ groceryLayer: value }),
              filters: groceryFilters,
              onFiltersChange: updateGroceryFilters,
              counts: groceryCounts,
              total: groceryLayerData?.stores?.length ?? 0,
              shownCount: filteredStores.length,
              onReset: resetGroceryFilters,
            }}
            jobs={{
              status: jobsStatus,
              areaEnabled: jobsLayerValue,
              onAreaEnabledChange: (value) => applyControls({ jobsLayer: value }),
              pointsEnabled: jobsPointsValue,
              onPointsEnabledChange: (value) => applyControls({ jobsPoints: value }),
              total: jobsData?.total ?? 0,
              kommuneCount: jobsKommuneCount,
              fetchedAt: jobsData?.fetchedAt ?? null,
            }}
          />
        )}

        {typeof panels === 'function' ? panels(controlsNode, expandButton) : panels}
      </div>

      {children}
    </div>
  );
}
