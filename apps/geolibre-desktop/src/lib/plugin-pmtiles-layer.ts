import { useAppStore } from "@geolibre/core";
import {
  createPMTilesStoreLayer,
  PMTILES_PROTOCOL,
  readRemotePMTilesInfo,
  withPMTilesArchiveExtent,
} from "@geolibre/map/pmtiles-layer";
import type { GeoLibrePMTilesLayerOptions } from "@geolibre/plugins";
import { createLayerId } from "../components/layout/add-data/helpers";
import { pluginLayerMetadata } from "./plugin-layer-metadata";
import {
  clearLayerRequestHeaders,
  registerLayerRequestHeaders,
  validateRequestHeaders,
} from "./plugin-tile-request-headers";
import {
  validateOpacity,
  validateSourceLayers,
  withoutRenderRouting,
} from "./plugin-vector-tile-layer";

const METHOD = "addPMTilesLayer";

/**
 * Check the archive URL: absolute HTTP(S), with or without a `pmtiles://`
 * prefix.
 *
 * @param value - The plugin's URL.
 * @returns The trimmed URL without the prefix.
 */
function validateUrl(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  const url = trimmed.startsWith(`${PMTILES_PROTOCOL}://`)
    ? trimmed.slice(`${PMTILES_PROTOCOL}://`.length)
    : trimmed;
  let protocol: string | undefined;
  try {
    protocol = new URL(url).protocol;
  } catch {
    protocol = undefined;
  }
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error(`${METHOD}: url must be an absolute HTTP(S) URL of a PMTiles archive.`);
  }
  return url;
}

/**
 * Add a layer drawing a remote PMTiles archive for a plugin: the store record
 * Add Data → PMTiles builds, as one layer however many source layers it draws,
 * so the layer renders, styles, and saves like one the user added.
 *
 * @param name - The layer name shown in the Layers panel.
 * @param url - The archive's HTTP(S) URL.
 * @param options - The source layers to draw and the optional visibility,
 *   opacity, position, provenance metadata, and request headers.
 * @returns The new layer's id.
 */
export async function addPluginPMTilesLayer(
  name: string,
  url: string,
  options?: GeoLibrePMTilesLayerOptions,
): Promise<string> {
  // Plugins can be plain JavaScript; the name is the Layers panel label and is
  // saved with the project.
  if (typeof name !== "string" || name.trim() === "") {
    throw new Error(`${METHOD}: name must be a non-empty string.`);
  }
  const archiveUrl = validateUrl(url);
  const {
    sourceLayers: requestedSourceLayers,
    visible,
    opacity,
    beforeLayerId,
    metadata: requestedMetadata,
    headers: requestedHeaders,
  } = options ?? {};
  const requested =
    requestedSourceLayers === undefined
      ? undefined
      : validateSourceLayers(METHOD, requestedSourceLayers);
  validateOpacity(METHOD, opacity);
  const metadata = pluginLayerMetadata(METHOD, requestedMetadata);
  const headers =
    requestedHeaders === undefined ? null : validateRequestHeaders(METHOD, requestedHeaders);

  // The layer isn't in the store yet to register headers for, so the header
  // and metadata reads take them directly.
  const info = await readRemotePMTilesInfo(archiveUrl, undefined, headers ?? undefined);
  let sourceLayers: string[] = [];
  if (info.tileType === "raster") {
    if (requested) {
      throw new Error(
        `${METHOD}: options.sourceLayers is for a vector archive; this one is raster.`,
      );
    }
  } else {
    sourceLayers = requested ?? info.sourceLayers;
    if (sourceLayers.length === 0) {
      throw new Error(
        `${METHOD}: the archive's metadata lists no source layers; name them in options.sourceLayers.`,
      );
    }
    // An archive without metadata can't be checked, so its names are taken as given.
    const missing =
      info.sourceLayers.length > 0
        ? sourceLayers.find((sourceLayer) => !info.sourceLayers.includes(sourceLayer))
        : undefined;
    if (missing !== undefined) {
      throw new Error(`${METHOD}: the archive has no source layer "${missing}".`);
    }
  }

  const layer = withPMTilesArchiveExtent(
    createPMTilesStoreLayer({
      id: createLayerId(),
      name,
      url: archiveUrl,
      tileType: info.tileType,
      ...(info.encoding ? { encoding: info.encoding } : {}),
      sourceLayers,
      visible,
      opacity,
    }),
    info,
  );
  // From here the archive's reads look its headers up by URL, so they have to
  // be in place before the layer reaches the map.
  registerLayerRequestHeaders(METHOD, layer, headers);
  try {
    useAppStore
      .getState()
      .addLayer(
        { ...layer, metadata: { ...withoutRenderRouting(metadata), ...layer.metadata } },
        beforeLayerId ?? null,
      );
  } catch (error) {
    clearLayerRequestHeaders(layer.id);
    throw error;
  }
  return layer.id;
}
