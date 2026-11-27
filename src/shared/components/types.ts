export type Site = { id: string; name: string; url: string };
export type Collection = {
  id: string;
  name: string;
  color: string;
  font?: string | null;
  nameFont?: string | null;
  titleFontSize?: number | null;
  cardFont?: string | null;
  cardFontSize?: number | null;
  sites: Site[];
};
