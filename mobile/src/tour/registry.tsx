import { createContext, type ComponentRef, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';

export type Rect = { x: number; y: number; width: number; height: number };
export type TargetId = 'home.today' | 'sell' | 'stock' | 'money' | 'tax' | 'taxmate';

type Measure = () => Promise<Rect | null>;

/** What the tour provider shares with the controls it can point at. */
export type TourRegistry = {
  register: (id: TargetId, measure: Measure) => () => void;
  layoutChanged: (id: TargetId) => void;
};

export const TourRegistryContext = createContext<TourRegistry | null>(null);

/**
 * Ref and layout handler to put on a control the tour may point at. Does nothing
 * outside the tour provider, so screens render the same in tests and stacks.
 */
export function useTourTarget(id: TargetId) {
  const registry = useContext(TourRegistryContext);
  const [node, attach] = useState<ComponentRef<typeof View> | null>(null);
  useEffect(() => {
    if (!registry || !node) return undefined;
    return registry.register(id, () =>
      new Promise<Rect | null>((resolve) => {
        node.measureInWindow((x, y, width, height) => {
          resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
        });
      }),
    );
  }, [registry, id, node]);
  const onLayout = useCallback(
    (_event: LayoutChangeEvent) => registry?.layoutChanged(id),
    [registry, id],
  );
  return { attach, onLayout };
}

/** Wraps children in a View the tour can measure. */
export function TourTarget({ id, children }: { id: TargetId; children: ReactNode }) {
  const props = useTourTarget(id);
  // eslint-disable-next-line react-hooks/refs -- callback ref, not a ref read
  return <View ref={props.attach} onLayout={props.onLayout} collapsable={false}>{children}</View>;
}
