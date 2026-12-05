import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg from 'react-native-svg';

/**
 * A background drawing that fills its parent exactly. Percent sizes on an Svg
 * came out about a sixth too small on some Android phones, leaving a plain
 * strip at the edge of a card, so this measures the parent and draws at that
 * size. Draw in a `viewBox` of 0 0 100 100; it stretches to fit.
 */
export function FillSvg({ children }: { children: ReactNode }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      onLayout={(event) => setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height })}
    >
      {size ? (
        <Svg width={size.w} height={size.h} viewBox="0 0 100 100" preserveAspectRatio="none">
          {children}
        </Svg>
      ) : null}
    </View>
  );
}
