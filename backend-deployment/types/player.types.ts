// Additive Player schema. Regenerate against production after Lovable applies the package.
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
export type DeviceRow = {
  user_id: string;
  device_id: string;
  name: string;
  platform: 'windows' | 'ios' | 'web';
  client_version: string;
  capabilities: Json;
  auth_session_id: string;
  last_seen_at: string;
  created_at: string;
  revoked_at: string | null;
};
export type ServerRow = { user_id: string; server_id: string; name: string; created_at: string };
export type ListenRow = {
  user_id: string;
  event_id: string;
  playback_session_id: string;
  server_id: string;
  track_id: string;
  device_id: string;
  title: string;
  artist: string;
  album: string;
  started_at: string;
  listened_seconds: number;
  duration_seconds: number;
  completed: boolean;
  scrobble_status: 'pending' | 'submitted' | 'uncertain' | 'ineligible';
  updated_at: string;
};
export type PlaybackRow = {
  user_id: string;
  device_id: string;
  server_id: string;
  playback_session_id: string;
  revision: number;
  state: Json;
  updated_at: string;
};
export type PreferencesRow = {
  user_id: string;
  revision: number;
  preferences: Json;
  updated_at: string;
};
type Table<R, I = R, U = Partial<I>> = { Row: R; Insert: I; Update: U; Relationships: [] };
export type Database = {
  public: {
    Tables: {
      profiles: Table<{
        user_id: string;
        username: string;
        display_name: string | null;
        avatar_url: string | null;
      }>;
      player_devices: Table<
        DeviceRow,
        Omit<DeviceRow, 'auth_session_id' | 'created_at' | 'revoked_at'> & { revoked_at?: null }
      >;
      player_server_instances: Table<ServerRow, Omit<ServerRow, 'created_at'>>;
      player_listen_events: Table<ListenRow>;
      player_playback_state: Table<PlaybackRow>;
      player_preferences: Table<PreferencesRow>;
      player_scrobble_claims: Table<{
        user_id: string;
        playback_session_id: string;
        server_id: string;
        track_id: string;
        device_id: string;
        created_at: string;
      }>;
    };
    Views: { [_ in never]: never };
    Functions: {
      player_revoke_device: { Args: { target_device_id: string }; Returns: undefined };
      player_claim_scrobble: {
        Args: { session_id: string; server: string; track: string; device: string };
        Returns: boolean;
      };
      player_save_preferences: {
        Args: { expected_revision: number; value: Json };
        Returns: number;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
