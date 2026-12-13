import type { PlacedBookTransform, ShelfBayLayout } from '../types';

export interface ReorderResult {
  changed: boolean;
  nextLayout: ShelfBayLayout;
}

/**
 * Computes a physically valid same-era book reorder when dragging `draggedId` horizontally
 * to world X coordinate `dragWorldX` inside its bay.
 *
 * Guarantees:
 * - Books strictly remain within their own historical era bay (same era only).
 * - If a book from a horizontal stack is dragged laterally away from the stack center,
 *   it cleanly detaches from the stack into an upright standing slot so physical gravity stays true.
 * - Order updates deterministically based on the 3D centers of the remaining items in the bay,
 *   allowing `computeBayPlacement` to smoothly re-solve zero-gap contact physics in real time.
 */
export function computeSameEraDragReorder(
  layout: ShelfBayLayout,
  placements: PlacedBookTransform[],
  draggedId: string,
  dragWorldX: number
): ReorderResult {
  const curIdx = layout.ids.indexOf(draggedId);
  if (curIdx < 0) return { changed: false, nextLayout: layout };

  const placementById = new Map(placements.map((p) => [p.id, p]));
  const wasInStack = layout.stack.includes(draggedId);

  // Compute representative visual center-X for every book currently placed in the bay
  const centerOf = (id: string): number => {
    const p = placementById.get(id);
    if (!p) return 0;
    if (p.pose === 'flat') {
      // Flat book's visual center is offset by +H/2 * cos(yaw) from its spine-left origin
      const yaw = p.rotation[1];
      return p.position[0] + (p.spec.height / 2) * Math.cos(yaw);
    }
    return p.position[0];
  };

  // Handle dragging a stacked book: if pulled > 7cm away from the stack center, stand it upright into the row!
  let nextStack = [...layout.stack];
  if (wasInStack) {
    const stackCenterX = centerOf(draggedId);
    if (Math.abs(dragWorldX - stackCenterX) > 0.075) {
      nextStack = nextStack.filter((id) => id !== draggedId);
    } else {
      // Still right over the stack -> keep order stable
      return { changed: false, nextLayout: layout };
    }
  }

  // Build ordered list of the other items in the bay along X
  const others = layout.ids.filter((id) => id !== draggedId);
  // Count how many non-stack-duplicate visual centers lie strictly to the left of dragWorldX
  let targetIdx = 0;
  for (let i = 0; i < others.length; i++) {
    const otherId = others[i];
    const cx = centerOf(otherId);
    if (dragWorldX > cx) {
      targetIdx = i + 1;
    }
  }

  // Avoid jumping right into the middle of an intact flat stack (snap cleanly before or after the stack block)
  if (nextStack.length > 0 && targetIdx > 0 && targetIdx < others.length) {
    const leftIsStack = nextStack.includes(others[targetIdx - 1]);
    const rightIsStack = nextStack.includes(others[targetIdx]);
    if (leftIsStack && rightIsStack) {
      // Snap to whichever side of the stack is closer
      const stackCenter = centerOf(nextStack[0]);
      if (dragWorldX < stackCenter) {
        while (targetIdx > 0 && nextStack.includes(others[targetIdx - 1])) targetIdx--;
      } else {
        while (targetIdx < others.length && nextStack.includes(others[targetIdx])) targetIdx++;
      }
    }
  }

  const nextIds = [...others];
  nextIds.splice(targetIdx, 0, draggedId);

  const idsChanged = nextIds.some((id, i) => id !== layout.ids[i]);
  const stackChanged = nextStack.length !== layout.stack.length;

  if (!idsChanged && !stackChanged) {
    return { changed: false, nextLayout: layout };
  }

  return {
    changed: true,
    nextLayout: {
      ids: nextIds,
      face: layout.face,
      stack: nextStack,
    },
  };
}
