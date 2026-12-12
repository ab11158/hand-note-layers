import { AnnotationDocument, BlankNotePage, getActiveLayer } from "./annotation";

export function readBlankPages(value: unknown): BlankNotePage[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  return value.filter((page): page is BlankNotePage => {
    if (!page || !Number.isSafeInteger(page.pageIndex) || page.pageIndex < 1 ||
      !Number.isSafeInteger(page.afterPageIndex) || page.afterPageIndex < 1 ||
      !Number.isFinite(page.width) || page.width < 1 || page.width > 14400 ||
      !Number.isFinite(page.height) || page.height < 1 || page.height > 14400 ||
      seen.has(page.pageIndex)) return false;
    seen.add(page.pageIndex);
    return true;
  }).slice(0, 500).map(({ pageIndex, afterPageIndex, width, height }) =>
    ({ pageIndex, afterPageIndex, width, height }));
}

// Annotation page IDs never shift when a blank page is inserted between PDF pages.
export function notePageOrder(document: AnnotationDocument, sourcePageCount: number): number[] {
  const order = Array.from({ length: sourcePageCount }, (_, index) => index + 1);
  for (const page of document.blankPages ?? []) {
    if (page.pageIndex <= sourcePageCount || order.includes(page.pageIndex)) continue;
    const anchor = order.indexOf(page.afterPageIndex);
    order.splice(anchor < 0 ? order.length : anchor + 1, 0, page.pageIndex);
  }
  return order;
}

export function insertBlankPage(
  document: AnnotationDocument, sourcePageCount: number, afterPageIndex: number,
  width: number, height: number
): BlankNotePage | null {
  if ((document.blankPages?.length ?? 0) >= 500) return null;
  const order = notePageOrder(document, sourcePageCount);
  if (!order.includes(afterPageIndex)) return null;
  const page = { pageIndex: Math.max(sourcePageCount, ...order) + 1, afterPageIndex, width, height };
  if (!readBlankPages([page]).length) return null;
  document.blankPages = [...(document.blankPages ?? []), page];
  return page;
}

export function deleteBlankPage(document: AnnotationDocument, sourcePageCount: number, pageIndex: number): boolean {
  if (pageIndex <= sourcePageCount || !document.blankPages?.some(page => page.pageIndex === pageIndex)) return false;
  const order = notePageOrder(document, sourcePageCount).filter(id => id !== pageIndex);
  const pages = new Map(document.blankPages.map(page => [page.pageIndex, page]));
  // Re-anchor in display order so deleting a parent never relocates its descendants.
  document.blankPages = order.flatMap((id, index) => {
    const page = pages.get(id);
    return page ? [{ ...page, afterPageIndex: order[index - 1] }] : [];
  });
  document.layers = document.layers.filter(layer => layer.whiteboard?.bounds.pageIndex !== pageIndex);
  for (const layer of document.layers) {
    layer.strokes = layer.strokes.filter(stroke => stroke.pageIndex !== pageIndex);
    if (layer.images) layer.images = layer.images.filter(image =>
      (image.pageIndex ?? image.sourceBounds.pageIndex) !== pageIndex);
  }
  document.draftWhiteboards = document.draftWhiteboards?.filter(draft => draft.pageIndex !== pageIndex);
  getActiveLayer(document);
  return true;
}
