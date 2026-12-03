// Starter items: about 12 common things each kind of shop sells, shown as
// picture tiles in the last setup step so a new owner taps instead of types.
// No prices: the owner sets those. Names are i18n keys so the product is saved
// in the owner's language. A first draft, to be checked by someone who knows
// the shops (and the Nyanja names) before release.
// Framework-free so it runs in plain Node tests.

import type { ProfileId } from './types';

export interface StarterItem {
  /** Stable id within the profile, e.g. 'mealie_meal'. */
  id: string;
  /** i18n key for the product name, e.g. 'starter.grocery.mealie_meal'. */
  nameKey: string;
  /** One of the profile's categories; drives the tile's icon. */
  category: string;
  /** One of the profile's units. */
  unit: string;
}

type Row = [id: string, category: string, unit: string];

const ROWS: Record<ProfileId, Row[]> = {
  fashion: [
    ['dress', 'Dresses', 'piece'],
    ['skirt', 'Dresses', 'piece'],
    ['blouse', 'Shirts', 'piece'],
    ['shirt', 'Shirts', 'piece'],
    ['t_shirt', 'Shirts', 'piece'],
    ['trousers', 'Trousers', 'piece'],
    ['jeans', 'Trousers', 'piece'],
    ['chitenge', 'Chitenge', 'piece'],
    ['shoes', 'Shoes', 'piece'],
    ['sandals', 'Shoes', 'piece'],
    ['handbag', 'Bags', 'piece'],
    ['belt', 'Accessories', 'piece'],
  ],
  salaula: [
    ['women_dress', 'Women', 'piece'],
    ['women_top', 'Women', 'piece'],
    ['women_skirt', 'Women', 'piece'],
    ['men_shirt', 'Men', 'piece'],
    ['men_trousers', 'Men', 'piece'],
    ['men_jacket', 'Men', 'piece'],
    ['jersey', 'Men', 'piece'],
    ['kids_clothes', 'Children', 'piece'],
    ['shoes', 'Shoes', 'piece'],
    ['bag', 'Bags', 'piece'],
    ['blanket', 'Household', 'piece'],
    ['curtains', 'Household', 'piece'],
  ],
  health_beauty: [
    ['lotion', 'Skincare', 'bottle'],
    ['petroleum_jelly', 'Skincare', 'piece'],
    ['soap', 'Skincare', 'piece'],
    ['lipstick', 'Makeup', 'piece'],
    ['hair_food', 'Hair', 'piece'],
    ['braids', 'Hair', 'pack'],
    ['perfume', 'Fragrance', 'bottle'],
    ['nail_polish', 'Nails', 'bottle'],
    ['painkillers', 'Pain relief', 'strip'],
    ['vitamins', 'Vitamins', 'box'],
    ['plasters', 'First aid', 'box'],
    ['diapers', 'Baby', 'pack'],
  ],
  bar: [
    ['lager', 'Beer', 'bottle'],
    ['castle', 'Beer', 'bottle'],
    ['opaque_beer', 'Beer', 'pack'],
    ['cider', 'Beer', 'bottle'],
    ['vodka', 'Spirits', 'shot'],
    ['whisky', 'Spirits', 'shot'],
    ['wine', 'Wine', 'bottle'],
    ['coke', 'Soft drinks', 'bottle'],
    ['fanta', 'Soft drinks', 'bottle'],
    ['water', 'Soft drinks', 'bottle'],
    ['energy_drink', 'Soft drinks', 'can'],
    ['crisps', 'Snacks', 'pack'],
  ],
  grocery: [
    ['mealie_meal', 'Food', 'pack'],
    ['rice', 'Food', 'kg'],
    ['sugar', 'Food', 'kg'],
    ['cooking_oil', 'Food', 'litre'],
    ['salt', 'Food', 'pack'],
    ['bread', 'Food', 'piece'],
    ['kapenta', 'Food', 'pack'],
    ['soya_pieces', 'Food', 'pack'],
    ['eggs', 'Food', 'piece'],
    ['drinks', 'Drinks', 'piece'],
    ['washing_powder', 'Household', 'pack'],
    ['bath_soap', 'Personal care', 'piece'],
  ],
  electronics: [
    ['phone', 'Phones', 'piece'],
    ['charger', 'Chargers', 'piece'],
    ['power_bank', 'Chargers', 'piece'],
    ['phone_case', 'Cases', 'piece'],
    ['screen_protector', 'Cases', 'piece'],
    ['earphones', 'Earphones', 'piece'],
    ['headphones', 'Earphones', 'piece'],
    ['usb_cable', 'Cables', 'piece'],
    ['memory_card', 'Accessories', 'piece'],
    ['flash_drive', 'Accessories', 'piece'],
    ['torch', 'Accessories', 'piece'],
    ['batteries', 'Accessories', 'piece'],
  ],
  general: [
    ['mealie_meal', 'Food', 'pack'],
    ['sugar', 'Food', 'pack'],
    ['cooking_oil', 'Food', 'piece'],
    ['bread', 'Food', 'piece'],
    ['drinks', 'Drinks', 'piece'],
    ['water', 'Drinks', 'piece'],
    ['soap', 'Household', 'piece'],
    ['washing_powder', 'Household', 'pack'],
    ['candles', 'Household', 'pack'],
    ['airtime', 'Electronics', 'piece'],
    ['batteries', 'Electronics', 'pack'],
    ['matches', 'Other', 'box'],
  ],
};

export const STARTER_ITEMS: Record<ProfileId, StarterItem[]> = Object.fromEntries(
  Object.entries(ROWS).map(([profile, rows]) => [
    profile,
    rows.map(([id, category, unit]) => ({ id, nameKey: `starter.${profile}.${id}`, category, unit })),
  ])
) as Record<ProfileId, StarterItem[]>;

export function starterItemsFor(profileId: ProfileId): StarterItem[] {
  return STARTER_ITEMS[profileId] ?? STARTER_ITEMS.general;
}
