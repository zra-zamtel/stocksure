// How a product looks when it has no photo yet: a tinted square with an icon
// for what it is. Pure so it can be tested without rendering.
import type { AndroidSymbol } from 'expo-symbols';

/**
 * Specific items, matched on the product name before anything else, so a
 * shop's starter items do not all share their category's icon. Nyanja names
 * from the starter lists are included.
 */
const NAME_RULES: readonly [RegExp, AndroidSymbol][] = [
  [/\begg|mazira/i, 'egg'],
  [/bread|buledi|\bbuns?\b|scone|cake/i, 'bakery_dining'],
  [/\brice\b|mpunga/i, 'rice_bowl'],
  [/mealie|\bufa\b|maize|flour/i, 'grain'],
  [/cooking oil|ophikira/i, 'water_drop'],
  [/kapenta|\bfish|nsomba/i, 'set_meal'],
  [/\bsoya/i, 'nutrition'],
  [/crisp|\bchips\b|makiripsi/i, 'fastfood'],
  [/energy drink|mphamvu/i, 'bolt'],
  [/^water$|^madzi$/i, 'water_full'],
  [/\bwine|vinyo/i, 'wine_bar'],
  [/vodka|whisk|wisiki|\bgin\b|brandy/i, 'liquor'],
  [/washing powder|wochapira/i, 'local_laundry_service'],
  [/\bsoap|\bsopo\b/i, 'soap'],
  [/candle|kandulo/i, 'candle'],
  [/\bmatches\b|machesi/i, 'local_fire_department'],
  [/\btorch|tochi/i, 'flashlight_on'],
  [/power bank|pawa banki/i, 'battery_charging_full'],
  [/batteries|battery|mabatire/i, 'battery_full'],
  [/airtime|\bma unit\b/i, 'sim_card'],
  [/memory card|memori/i, 'sd_card'],
  [/\bcable|chingwe/i, 'cable'],
  [/flash drive|^flash$/i, 'usb'],
  [/headphone|mahedifoni/i, 'headphones'],
  [/earphone|maeyafoni/i, 'earbuds'],
  [/charger|chaja/i, 'power'],
  [/blanket|bulangeti/i, 'bed'],
  [/curtain|makatani/i, 'curtains'],
  [/lipstick|lipstiki/i, 'brush'],
  [/shirt|blouse|\btop\b|malaya|bulauzi|t-shati|jersey|\bjesi\b/i, 'apparel'],
  [/painkiller|ululu/i, 'medication'],
  [/vitamin/i, 'pill'],
  [/plaster|pulasitala/i, 'healing'],
];

/** First match wins; categories are checked before the product name. */
const RULES: readonly [RegExp, AndroidSymbol][] = [
  [/shoe|sneaker|sandal|boot|slipper|heel/i, 'steps'],
  [/bag|purse|wallet/i, 'shopping_bag'],
  [/dress|shirt|blouse|top|trouser|jean|skirt|chitenge|cloth|jacket|women|men|child|kid|salaula|bale/i, 'checkroom'],
  [/beer|lager|spirit|wine|whisk|vodka|gin|brandy/i, 'sports_bar'],
  [/drink|soda|juice|water|cola|soft/i, 'local_drink'],
  [/bread|cake|bun|scone/i, 'bakery_dining'],
  [/snack|food|rice|mealie|maize|sugar|salt|oil|flour|frozen|grocer|kapenta|fish|meat/i, 'grocery'],
  [/phone|charger|cable|earphone|headphone|electronic|case|battery/i, 'smartphone'],
  [/pain|vitamin|first aid|medic|tablet|pill|syrup|pharm/i, 'medication'],
  [/skin|makeup|hair|fragrance|perfume|nail|cream|lotion|beauty|lip|soap/i, 'spa'],
  [/baby|nappy|diaper/i, 'child_care'],
  [/household|clean|detergent|bleach|broom/i, 'cleaning_services'],
  [/accessor|sock|belt|hat|cap|jewel|earring|watch|ring/i, 'diamond'],
];

export const FALLBACK_PRODUCT_ICON: AndroidSymbol = 'inventory_2';

export function productIcon(category?: string | null, name?: string | null): AndroidSymbol {
  if (name) for (const [pattern, icon] of NAME_RULES) if (pattern.test(name)) return icon;
  for (const text of [category, name]) {
    if (!text) continue;
    for (const [pattern, icon] of RULES) if (pattern.test(text)) return icon;
  }
  return FALLBACK_PRODUCT_ICON;
}

/** Every icon this module can return, for the glyph test. */
export const PRODUCT_ICONS: readonly AndroidSymbol[] = [
  ...NAME_RULES.map(([, icon]) => icon),
  ...RULES.map(([, icon]) => icon),
  FALLBACK_PRODUCT_ICON,
];

/**
 * A stable tint slot for a product, so the same product keeps its colour on
 * every screen. Hashing the id (not the name) keeps two "Shirt"s apart.
 */
export function tintSlot(key: string, slots: number): number {
  if (slots <= 0) return 0;
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % slots;
}
