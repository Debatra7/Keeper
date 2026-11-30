// UI view-models for the category strip / site cards — deliberately
// separate from the canonical domain entities in ./domain (different field
// names and a nested `sites` list shaped for rendering, not persistence).
export type Site = { id: string; name: string; url: string };
export type Category = {
  id: string;
  name: string;
  color: string;
  background?: { type: 'url'; url: string } | { type: 'upload'; asset_id: string } | null;
  font?: string | null;
  nameFont?: string | null;
  titleFontSize?: number | null;
  cardFont?: string | null;
  cardFontSize?: number | null;
  sites: Site[];
};
