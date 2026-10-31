export interface MetadataFields {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  year: string;
  trackNumber: string;
  discNumber: string;
}
export interface MetadataExport {
  trackId: string;
  serverPath: string | null;
  original: MetadataFields;
  draft: MetadataFields;
  artwork: { mimeType: string; base64: string } | null;
}
