/**
 * Generated from the Get-active-dev public schema.
 * Regenerate after applying migrations:
 *   npx supabase gen types typescript --project-id vewkyqyamwawyxflxiln --schema public > src/types/database.ts
 * Then keep the convenience aliases at the bottom of this file.
 *
 * Do not hand-edit the generated `Database` type.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.17';
  };
  public: {
    Tables: {
      active_member_applications: {
        Row: {
          applicant_id: string;
          applicant_role_title: string;
          contact_email: string | null;
          created_at: string;
          description: string;
          id: string;
          organization_category: string;
          organization_name: string;
          review_notes: string | null;
          reviewed_at: string | null;
          reviewer_id: string | null;
          status: Database['public']['Enums']['application_status'];
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          applicant_id: string;
          applicant_role_title: string;
          contact_email?: string | null;
          created_at?: string;
          description: string;
          id?: string;
          organization_category: string;
          organization_name: string;
          review_notes?: string | null;
          reviewed_at?: string | null;
          reviewer_id?: string | null;
          status?: Database['public']['Enums']['application_status'];
          university_id: string;
          updated_at?: string;
        };
        Update: {
          applicant_id?: string;
          applicant_role_title?: string;
          contact_email?: string | null;
          created_at?: string;
          description?: string;
          id?: string;
          organization_category?: string;
          organization_name?: string;
          review_notes?: string | null;
          reviewed_at?: string | null;
          reviewer_id?: string | null;
          status?: Database['public']['Enums']['application_status'];
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'active_member_applications_applicant_id_fkey';
            columns: ['applicant_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'active_member_applications_reviewer_id_fkey';
            columns: ['reviewer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'active_member_applications_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      active_member_memberships: {
        Row: {
          cancel_at_period_end: boolean;
          created_at: string;
          current_period_end: string | null;
          end_reason: string | null;
          ended_at: string | null;
          ends_at: string | null;
          id: string;
          provider_ref: string;
          source: string;
          starts_at: string;
          status: string;
          university_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          end_reason?: string | null;
          ended_at?: string | null;
          ends_at?: string | null;
          id?: string;
          provider_ref?: string;
          source?: string;
          starts_at?: string;
          status?: string;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          end_reason?: string | null;
          ended_at?: string | null;
          ends_at?: string | null;
          id?: string;
          provider_ref?: string;
          source?: string;
          starts_at?: string;
          status?: string;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'active_member_memberships_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'active_member_memberships_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      alumni_memberships: {
        Row: {
          cancel_at_period_end: boolean;
          created_at: string;
          current_period_end: string | null;
          end_reason: string | null;
          ended_at: string | null;
          ended_by: string | null;
          ends_at: string | null;
          granted_by: string | null;
          id: string;
          provider_ref: string | null;
          reason: string | null;
          source: string;
          starts_at: string;
          status: string;
          university_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          end_reason?: string | null;
          ended_at?: string | null;
          ended_by?: string | null;
          ends_at?: string | null;
          granted_by?: string | null;
          id?: string;
          provider_ref?: string | null;
          reason?: string | null;
          source: string;
          starts_at?: string;
          status?: string;
          university_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          end_reason?: string | null;
          ended_at?: string | null;
          ended_by?: string | null;
          ends_at?: string | null;
          granted_by?: string | null;
          id?: string;
          provider_ref?: string | null;
          reason?: string | null;
          source?: string;
          starts_at?: string;
          status?: string;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'alumni_memberships_ended_by_fkey';
            columns: ['ended_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'alumni_memberships_granted_by_fkey';
            columns: ['granted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'alumni_memberships_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'alumni_memberships_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      alumni_profiles: {
        Row: {
          created_at: string;
          current_city: string | null;
          degree: string | null;
          employer: string | null;
          industry: string | null;
          major: string | null;
          position: string | null;
          show_in_network: boolean;
          university_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          current_city?: string | null;
          degree?: string | null;
          employer?: string | null;
          industry?: string | null;
          major?: string | null;
          position?: string | null;
          show_in_network?: boolean;
          university_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          current_city?: string | null;
          degree?: string | null;
          employer?: string | null;
          industry?: string | null;
          major?: string | null;
          position?: string | null;
          show_in_network?: boolean;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'alumni_profiles_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'alumni_profiles_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          created_at: string;
          id: number;
          metadata: NonNullable<Json>;
          target_id: string | null;
          target_table: string | null;
          university_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          created_at?: string;
          id?: never;
          metadata?: NonNullable<Json>;
          target_id?: string | null;
          target_table?: string | null;
          university_id?: string | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          created_at?: string;
          id?: never;
          metadata?: NonNullable<Json>;
          target_id?: string | null;
          target_table?: string | null;
          university_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'audit_log_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'audit_log_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      content_reports: {
        Row: {
          context_excerpt: string | null;
          created_at: string;
          details: string;
          event_id: string | null;
          hype_man_message_id: string | null;
          id: string;
          post_excerpt: string | null;
          post_id: string | null;
          reason: Database['public']['Enums']['report_reason'];
          reported_user_id: string | null;
          reporter_id: string | null;
          resolution_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: Database['public']['Enums']['report_status'];
          target_kind: string;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          context_excerpt?: string | null;
          created_at?: string;
          details?: string;
          event_id?: string | null;
          hype_man_message_id?: string | null;
          id?: string;
          post_excerpt?: string | null;
          post_id?: string | null;
          reason: Database['public']['Enums']['report_reason'];
          reported_user_id?: string | null;
          reporter_id?: string | null;
          resolution_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: Database['public']['Enums']['report_status'];
          target_kind: string;
          university_id: string;
        };
        Update: {
          context_excerpt?: string | null;
          created_at?: string;
          details?: string;
          event_id?: string | null;
          hype_man_message_id?: string | null;
          id?: string;
          post_excerpt?: string | null;
          post_id?: string | null;
          reason?: Database['public']['Enums']['report_reason'];
          reported_user_id?: string | null;
          reporter_id?: string | null;
          resolution_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: Database['public']['Enums']['report_status'];
          target_kind?: string;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'content_reports_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'content_reports_hype_man_message_id_fkey';
            columns: ['hype_man_message_id'];
            isOneToOne: false;
            referencedRelation: 'hype_man_messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'content_reports_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'content_reports_reported_user_id_fkey';
            columns: ['reported_user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'content_reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'content_reports_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'content_reports_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      event_attendance: {
        Row: {
          accuracy_m: number | null;
          checked_in_at: string;
          distance_m: number | null;
          event_id: string;
          id: string;
          manual_class_year: number | null;
          manual_full_name: string | null;
          manual_reason: string | null;
          method: string;
          radius_m: number | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          revoke_reason: string | null;
          revoked_at: string | null;
          revoked_by: string | null;
          status: Database['public']['Enums']['attendance_status'];
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          accuracy_m?: number | null;
          checked_in_at?: string;
          distance_m?: number | null;
          event_id: string;
          id?: string;
          manual_class_year?: number | null;
          manual_full_name?: string | null;
          manual_reason?: string | null;
          method?: string;
          radius_m?: number | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          revoke_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          status?: Database['public']['Enums']['attendance_status'];
          university_id: string;
          user_id: string;
        };
        Update: {
          accuracy_m?: number | null;
          checked_in_at?: string;
          distance_m?: number | null;
          event_id?: string;
          id?: string;
          manual_class_year?: number | null;
          manual_full_name?: string | null;
          manual_reason?: string | null;
          method?: string;
          radius_m?: number | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          revoke_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          status?: Database['public']['Enums']['attendance_status'];
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_attendance_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_attendance_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_attendance_revoked_by_fkey';
            columns: ['revoked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_attendance_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_attendance_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_features: {
        Row: {
          event_id: string;
          featured_at: string;
          featured_by: string | null;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          event_id: string;
          featured_at?: string;
          featured_by?: string | null;
          university_id: string;
        };
        Update: {
          event_id?: string;
          featured_at?: string;
          featured_by?: string | null;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_features_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: true;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_features_featured_by_fkey';
            columns: ['featured_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_features_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      event_geofences: {
        Row: {
          created_at: string;
          event_id: string;
          latitude: number;
          longitude: number;
          opens_minutes_before: number;
          radius_m: number;
          university_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          event_id: string;
          latitude: number;
          longitude: number;
          opens_minutes_before?: number;
          radius_m?: number;
          university_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          event_id?: string;
          latitude?: number;
          longitude?: number;
          opens_minutes_before?: number;
          radius_m?: number;
          university_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'event_geofences_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: true;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_geofences_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_geofences_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_invites: {
        Row: {
          created_at: string;
          event_id: string;
          id: string;
          recipient_id: string;
          sender_id: string;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          event_id: string;
          id?: string;
          recipient_id: string;
          sender_id: string;
          university_id: string;
        };
        Update: {
          created_at?: string;
          event_id?: string;
          id?: string;
          recipient_id?: string;
          sender_id?: string;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_invites_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_invites_recipient_id_fkey';
            columns: ['recipient_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_invites_sender_id_fkey';
            columns: ['sender_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_invites_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      event_likes: {
        Row: {
          created_at: string;
          event_id: string | null;
          external_event_id: string | null;
          id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          event_id?: string | null;
          external_event_id?: string | null;
          id?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          event_id?: string | null;
          external_event_id?: string | null;
          id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_likes_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_likes_external_event_id_fkey';
            columns: ['external_event_id'];
            isOneToOne: false;
            referencedRelation: 'external_events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_likes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_manual_check_ins: {
        Row: {
          attendance_id: string;
          created_at: string;
          student_email: string;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attendance_id: string;
          created_at?: string;
          student_email: string;
          university_id: string;
          user_id: string;
        };
        Update: {
          attendance_id?: string;
          created_at?: string;
          student_email?: string;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_manual_check_ins_attendance_id_fkey';
            columns: ['attendance_id'];
            isOneToOne: true;
            referencedRelation: 'event_attendance';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_manual_check_ins_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_manual_check_ins_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_registrations: {
        Row: {
          created_at: string;
          event_id: string;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          event_id: string;
          university_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          event_id?: string;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_registrations_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_registrations_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_registrations_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_reminder_preferences: {
        Row: {
          minutes_before: number[];
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          minutes_before?: number[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          minutes_before?: number[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_reminder_preferences_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      events: {
        Row: {
          alumni_event: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          capacity: number | null;
          category: string;
          created_at: string;
          created_by: string | null;
          description: string;
          ends_at: string;
          going_count: number;
          host_kind: Database['public']['Enums']['event_host_kind'];
          host_name: string;
          id: string;
          image_path: string | null;
          location_address: string | null;
          location_latitude: number | null;
          location_longitude: number | null;
          location_name: string;
          organization_id: string | null;
          published_at: string | null;
          registration_required: boolean;
          rescheduled_at: string | null;
          reunion_class_year: number | null;
          share_with_other_campuses: boolean;
          starts_at: string;
          status: Database['public']['Enums']['event_status'];
          tags: string[];
          song_apple_music_url: string | null;
          song_artist: string | null;
          song_artwork_url: string | null;
          song_name: string | null;
          song_preview_url: string | null;
          song_spotify_url: string | null;
          song_youtube_music_url: string | null;
          song_track_id: number | null;
          ticket_url: string | null;
          title: string;
          under_review_at: string | null;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          alumni_event?: boolean;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          capacity?: number | null;
          category: string;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          ends_at: string;
          going_count?: number;
          host_kind?: Database['public']['Enums']['event_host_kind'];
          host_name?: string;
          id?: string;
          image_path?: string | null;
          location_address?: string | null;
          location_latitude?: number | null;
          location_longitude?: number | null;
          location_name: string;
          organization_id?: string | null;
          published_at?: string | null;
          registration_required?: boolean;
          rescheduled_at?: string | null;
          reunion_class_year?: number | null;
          share_with_other_campuses?: boolean;
          starts_at: string;
          status?: Database['public']['Enums']['event_status'];
          tags?: string[];
          song_apple_music_url?: string | null;
          song_artist?: string | null;
          song_artwork_url?: string | null;
          song_name?: string | null;
          song_preview_url?: string | null;
          song_spotify_url?: string | null;
          song_youtube_music_url?: string | null;
          song_track_id?: number | null;
          ticket_url?: string | null;
          title: string;
          under_review_at?: string | null;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          alumni_event?: boolean;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          capacity?: number | null;
          category?: string;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          ends_at?: string;
          going_count?: number;
          host_kind?: Database['public']['Enums']['event_host_kind'];
          host_name?: string;
          id?: string;
          image_path?: string | null;
          location_address?: string | null;
          location_latitude?: number | null;
          location_longitude?: number | null;
          location_name?: string;
          organization_id?: string | null;
          published_at?: string | null;
          registration_required?: boolean;
          rescheduled_at?: string | null;
          reunion_class_year?: number | null;
          share_with_other_campuses?: boolean;
          starts_at?: string;
          status?: Database['public']['Enums']['event_status'];
          tags?: string[];
          song_apple_music_url?: string | null;
          song_artist?: string | null;
          song_artwork_url?: string | null;
          song_name?: string | null;
          song_preview_url?: string | null;
          song_spotify_url?: string | null;
          song_youtube_music_url?: string | null;
          song_track_id?: number | null;
          ticket_url?: string | null;
          title?: string;
          under_review_at?: string | null;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'events_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      external_events: {
        Row: {
          cancelled_at: string | null;
          created_at: string;
          created_by: string | null;
          description: string;
          ends_at: string;
          host_name: string;
          id: string;
          location_address: string | null;
          location_name: string;
          nearby_university_id: string;
          source_url: string;
          starts_at: string;
          tags: string[];
          title: string;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cancelled_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          ends_at: string;
          host_name?: string;
          id?: string;
          location_address?: string | null;
          location_name: string;
          nearby_university_id: string;
          source_url: string;
          starts_at: string;
          tags?: string[];
          title: string;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          cancelled_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          ends_at?: string;
          host_name?: string;
          id?: string;
          location_address?: string | null;
          location_name?: string;
          nearby_university_id?: string;
          source_url?: string;
          starts_at?: string;
          tags?: string[];
          title?: string;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'external_events_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'external_events_nearby_university_id_fkey';
            columns: ['nearby_university_id'];
            isOneToOne: false;
            referencedRelation: 'nearby_universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'external_events_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      friend_connections: {
        Row: {
          addressee_id: string;
          created_at: string;
          id: string;
          requester_id: string;
          responded_at: string | null;
          status: Database['public']['Enums']['connection_status'];
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          addressee_id: string;
          created_at?: string;
          id?: string;
          requester_id: string;
          responded_at?: string | null;
          status?: Database['public']['Enums']['connection_status'];
          university_id: string;
        };
        Update: {
          addressee_id?: string;
          created_at?: string;
          id?: string;
          requester_id?: string;
          responded_at?: string | null;
          status?: Database['public']['Enums']['connection_status'];
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'friend_connections_addressee_id_fkey';
            columns: ['addressee_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'friend_connections_requester_id_fkey';
            columns: ['requester_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'friend_connections_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      friend_finder_settings: {
        Row: {
          ask_me_about: string;
          created_at: string;
          discoverable: boolean;
          intro: string;
          show_class_year: boolean;
          show_shared_events: boolean;
          university_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          ask_me_about?: string;
          created_at?: string;
          discoverable?: boolean;
          intro?: string;
          show_class_year?: boolean;
          show_shared_events?: boolean;
          university_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          ask_me_about?: string;
          created_at?: string;
          discoverable?: boolean;
          intro?: string;
          show_class_year?: boolean;
          show_shared_events?: boolean;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'friend_finder_settings_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'friend_finder_settings_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      friend_finder_swipes: {
        Row: {
          action: string;
          created_at: string;
          last_passed_at: string | null;
          pass_count: number;
          swiper_id: string;
          target_id: string;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          created_at?: string;
          last_passed_at?: string | null;
          pass_count?: number;
          swiper_id: string;
          target_id: string;
          university_id: string;
        };
        Update: {
          action?: string;
          created_at?: string;
          last_passed_at?: string | null;
          pass_count?: number;
          swiper_id?: string;
          target_id?: string;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'friend_finder_swipes_swiper_id_fkey';
            columns: ['swiper_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'friend_finder_swipes_target_id_fkey';
            columns: ['target_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'friend_finder_swipes_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      hype_man_conversations: {
        Row: {
          created_at: string;
          id: string;
          title: string;
          university_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          title: string;
          university_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          title?: string;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'hype_man_conversations_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'hype_man_conversations_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      hype_man_messages: {
        Row: {
          answer: Json | null;
          content: string;
          conversation_id: string;
          created_at: string;
          id: string;
          request_id: string | null;
          role: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          answer?: Json | null;
          content: string;
          conversation_id: string;
          created_at?: string;
          id?: string;
          request_id?: string | null;
          role: string;
          user_id: string;
        };
        Update: {
          answer?: Json | null;
          content?: string;
          conversation_id?: string;
          created_at?: string;
          id?: string;
          request_id?: string | null;
          role?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'hype_man_messages_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'hype_man_conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'hype_man_messages_request_id_fkey';
            columns: ['request_id'];
            isOneToOne: false;
            referencedRelation: 'hype_man_requests';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'hype_man_messages_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      hype_man_requests: {
        Row: {
          completed_at: string | null;
          conversation_id: string | null;
          created_at: string;
          error_code: string | null;
          flags: string[];
          id: string;
          input_tokens: number | null;
          message_chars: number;
          model: string | null;
          output_tokens: number | null;
          provider: string | null;
          status: string;
          tool_calls: number | null;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          conversation_id?: string | null;
          created_at?: string;
          error_code?: string | null;
          flags?: string[];
          id?: string;
          input_tokens?: number | null;
          message_chars: number;
          model?: string | null;
          output_tokens?: number | null;
          provider?: string | null;
          status?: string;
          tool_calls?: number | null;
          university_id: string;
          user_id: string;
        };
        Update: {
          completed_at?: string | null;
          conversation_id?: string | null;
          created_at?: string;
          error_code?: string | null;
          flags?: string[];
          id?: string;
          input_tokens?: number | null;
          message_chars?: number;
          model?: string | null;
          output_tokens?: number | null;
          provider?: string | null;
          status?: string;
          tool_calls?: number | null;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'hype_man_requests_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'hype_man_conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'hype_man_requests_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'hype_man_requests_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      interests: {
        Row: {
          category: string;
          key: string;
          label: string;
          sort_order: number;
        };
        ComputedFields: never;
        Insert: {
          category: string;
          key: string;
          label: string;
          sort_order?: number;
        };
        Update: {
          category?: string;
          key?: string;
          label?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      member_suspensions: {
        Row: {
          created_at: string;
          created_by: string | null;
          ends_at: string | null;
          id: string;
          lift_note: string | null;
          lifted_at: string | null;
          lifted_by: string | null;
          reason: string;
          report_id: string | null;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          ends_at?: string | null;
          id?: string;
          lift_note?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason: string;
          report_id?: string | null;
          university_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          ends_at?: string | null;
          id?: string;
          lift_note?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason?: string;
          report_id?: string | null;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'member_suspensions_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'member_suspensions_lifted_by_fkey';
            columns: ['lifted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'member_suspensions_report_id_fkey';
            columns: ['report_id'];
            isOneToOne: false;
            referencedRelation: 'content_reports';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'member_suspensions_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'member_suspensions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      nearby_universities: {
        Row: {
          city: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          latitude: number;
          linked_university_id: string | null;
          longitude: number;
          name: string;
          state: string | null;
          university_id: string;
          updated_at: string;
          website_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          city?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          latitude: number;
          linked_university_id?: string | null;
          longitude: number;
          name: string;
          state?: string | null;
          university_id: string;
          updated_at?: string;
          website_url?: string | null;
        };
        Update: {
          city?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          latitude?: number;
          linked_university_id?: string | null;
          longitude?: number;
          name?: string;
          state?: string | null;
          university_id?: string;
          updated_at?: string;
          website_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'nearby_universities_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'nearby_universities_linked_university_id_fkey';
            columns: ['linked_university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'nearby_universities_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      notification_preferences: {
        Row: {
          category: Database['public']['Enums']['notification_category'];
          in_app_enabled: boolean;
          push_enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          category: Database['public']['Enums']['notification_category'];
          in_app_enabled?: boolean;
          push_enabled?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category?: Database['public']['Enums']['notification_category'];
          in_app_enabled?: boolean;
          push_enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notification_preferences_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      notification_settings: {
        Row: {
          push_enabled: boolean;
          quiet_end: string;
          quiet_hours_enabled: boolean;
          quiet_start: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          push_enabled?: boolean;
          quiet_end?: string;
          quiet_hours_enabled?: boolean;
          quiet_start?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          push_enabled?: boolean;
          quiet_end?: string;
          quiet_hours_enabled?: boolean;
          quiet_start?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notification_settings_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      notifications: {
        Row: {
          body: string;
          category: Database['public']['Enums']['notification_category'];
          created_at: string;
          data: NonNullable<Json>;
          id: string;
          read_at: string | null;
          title: string;
          university_id: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string;
          category: Database['public']['Enums']['notification_category'];
          created_at?: string;
          data?: NonNullable<Json>;
          id?: string;
          read_at?: string | null;
          title: string;
          university_id?: string | null;
          user_id: string;
        };
        Update: {
          body?: string;
          category?: Database['public']['Enums']['notification_category'];
          created_at?: string;
          data?: NonNullable<Json>;
          id?: string;
          read_at?: string | null;
          title?: string;
          university_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notifications_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      organization_contacts: {
        Row: {
          contact_email: string | null;
          instagram_handle: string | null;
          organization_id: string;
          review_reason: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          submitted_at: string;
          submitted_by: string | null;
          university_id: string;
          updated_at: string;
          website_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          contact_email?: string | null;
          instagram_handle?: string | null;
          organization_id: string;
          review_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          submitted_at?: string;
          submitted_by?: string | null;
          university_id?: string;
          updated_at?: string;
          website_url?: string | null;
        };
        Update: {
          contact_email?: string | null;
          instagram_handle?: string | null;
          organization_id?: string;
          review_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          submitted_at?: string;
          submitted_by?: string | null;
          university_id?: string;
          updated_at?: string;
          website_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_contacts_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: true;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_contacts_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_contacts_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_contacts_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      organization_limit_overrides: {
        Row: {
          max_officers: number | null;
          max_organizations: number | null;
          note: string | null;
          university_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          max_officers?: number | null;
          max_organizations?: number | null;
          note?: string | null;
          university_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          max_officers?: number | null;
          max_organizations?: number | null;
          note?: string | null;
          university_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_limit_overrides_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_limit_overrides_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      organization_members: {
        Row: {
          added_by: string | null;
          created_at: string;
          organization_id: string;
          role: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          added_by?: string | null;
          created_at?: string;
          organization_id: string;
          role: string;
          user_id: string;
        };
        Update: {
          added_by?: string | null;
          created_at?: string;
          organization_id?: string;
          role?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_members_added_by_fkey';
            columns: ['added_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_members_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_members_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      organizations: {
        Row: {
          category: string;
          created_at: string;
          description: string;
          id: string;
          kind: Database['public']['Enums']['event_host_kind'];
          logo_path: string | null;
          name: string;
          owner_id: string;
          status: string;
          suspended_at: string | null;
          suspended_reason: string | null;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          category: string;
          created_at?: string;
          description?: string;
          id?: string;
          kind?: Database['public']['Enums']['event_host_kind'];
          logo_path?: string | null;
          name: string;
          owner_id: string;
          status?: string;
          suspended_at?: string | null;
          suspended_reason?: string | null;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          description?: string;
          id?: string;
          kind?: Database['public']['Enums']['event_host_kind'];
          logo_path?: string | null;
          name?: string;
          owner_id?: string;
          status?: string;
          suspended_at?: string | null;
          suspended_reason?: string | null;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organizations_owner_id_fkey';
            columns: ['owner_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organizations_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      permissions: {
        Row: {
          description: string;
          grantable: boolean;
          key: string;
        };
        ComputedFields: never;
        Insert: {
          description: string;
          grantable?: boolean;
          key: string;
        };
        Update: {
          description?: string;
          grantable?: boolean;
          key?: string;
        };
        Relationships: [];
      };
      post_hides: {
        Row: {
          created_at: string;
          post_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          post_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          post_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_hides_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_hides_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      post_likes: {
        Row: {
          created_at: string;
          post_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          post_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          post_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_likes_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_likes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      post_shares: {
        Row: {
          channel: Database['public']['Enums']['post_share_channel'];
          created_at: string;
          id: string;
          post_id: string;
          recipient_id: string | null;
          sharer_id: string;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          channel: Database['public']['Enums']['post_share_channel'];
          created_at?: string;
          id?: string;
          post_id: string;
          recipient_id?: string | null;
          sharer_id: string;
          university_id: string;
        };
        Update: {
          channel?: Database['public']['Enums']['post_share_channel'];
          created_at?: string;
          id?: string;
          post_id?: string;
          recipient_id?: string | null;
          sharer_id?: string;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'post_shares_post_id_fkey';
            columns: ['post_id'];
            isOneToOne: false;
            referencedRelation: 'posts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_shares_recipient_id_fkey';
            columns: ['recipient_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_shares_sharer_id_fkey';
            columns: ['sharer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'post_shares_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      posts: {
        Row: {
          audience: Database['public']['Enums']['event_host_kind'];
          author_id: string;
          body: string;
          created_at: string;
          edited_at: string | null;
          event_id: string | null;
          id: string;
          image_path: string | null;
          like_count: number;
          organization_id: string | null;
          share_count: number;
          moderation_note: string | null;
          moderation_reviewed_at: string | null;
          moderation_reviewed_by: string | null;
          moderation_status: string;
          rejection_reason: string | null;
          screening: Json;
          screening_submitted_at: string | null;
          under_review_at: string | null;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          audience?: Database['public']['Enums']['event_host_kind'];
          author_id: string;
          body: string;
          created_at?: string;
          edited_at?: string | null;
          event_id?: string | null;
          id?: string;
          image_path?: string | null;
          like_count?: number;
          organization_id?: string | null;
          share_count?: number;
          moderation_note?: string | null;
          moderation_reviewed_at?: string | null;
          moderation_reviewed_by?: string | null;
          moderation_status?: string;
          rejection_reason?: string | null;
          screening?: Json;
          screening_submitted_at?: string | null;
          under_review_at?: string | null;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          audience?: Database['public']['Enums']['event_host_kind'];
          author_id?: string;
          body?: string;
          created_at?: string;
          edited_at?: string | null;
          event_id?: string | null;
          id?: string;
          image_path?: string | null;
          like_count?: number;
          organization_id?: string | null;
          share_count?: number;
          moderation_note?: string | null;
          moderation_reviewed_at?: string | null;
          moderation_reviewed_by?: string | null;
          moderation_status?: string;
          rejection_reason?: string | null;
          screening?: Json;
          screening_submitted_at?: string | null;
          under_review_at?: string | null;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'posts_author_id_fkey';
            columns: ['author_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'posts_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'posts_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'posts_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      profile_interests: {
        Row: {
          created_at: string;
          interest_key: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          interest_key: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          interest_key?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'profile_interests_interest_key_fkey';
            columns: ['interest_key'];
            isOneToOne: false;
            referencedRelation: 'interests';
            referencedColumns: ['key'];
          },
          {
            foreignKeyName: 'profile_interests_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      profiles: {
        Row: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string | null;
          bio: string;
          created_at: string;
          display_name: string;
          graduation_year: number | null;
          id: string;
          job_title: string | null;
          major: string | null;
          university_id: string | null;
          updated_at: string;
          username: string | null;
          verification_note: string | null;
          verification_status: Database['public']['Enums']['verification_status'];
          verified_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          account_type?: Database['public']['Enums']['account_type'];
          avatar_path?: string | null;
          bio?: string;
          created_at?: string;
          display_name?: string;
          graduation_year?: number | null;
          id: string;
          job_title?: string | null;
          major?: string | null;
          university_id?: string | null;
          updated_at?: string;
          username?: string | null;
          verification_note?: string | null;
          verification_status?: Database['public']['Enums']['verification_status'];
          verified_at?: string | null;
        };
        Update: {
          account_type?: Database['public']['Enums']['account_type'];
          avatar_path?: string | null;
          bio?: string;
          created_at?: string;
          display_name?: string;
          graduation_year?: number | null;
          id?: string;
          job_title?: string | null;
          major?: string | null;
          university_id?: string | null;
          updated_at?: string;
          username?: string | null;
          verification_note?: string | null;
          verification_status?: Database['public']['Enums']['verification_status'];
          verified_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      push_tokens: {
        Row: {
          created_at: string;
          disabled_at: string | null;
          disabled_reason: string | null;
          id: string;
          last_registered_at: string;
          platform: string;
          token: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          disabled_at?: string | null;
          disabled_reason?: string | null;
          id?: string;
          last_registered_at?: string;
          platform: string;
          token: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          disabled_at?: string | null;
          disabled_reason?: string | null;
          id?: string;
          last_registered_at?: string;
          platform?: string;
          token?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'push_tokens_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      role_permissions: {
        Row: {
          permission: string;
          role: Database['public']['Enums']['app_role'];
        };
        ComputedFields: never;
        Insert: {
          permission: string;
          role: Database['public']['Enums']['app_role'];
        };
        Update: {
          permission?: string;
          role?: Database['public']['Enums']['app_role'];
        };
        Relationships: [
          {
            foreignKeyName: 'role_permissions_permission_fkey';
            columns: ['permission'];
            isOneToOne: false;
            referencedRelation: 'permissions';
            referencedColumns: ['key'];
          },
        ];
      };
      universities: {
        Row: {
          city: string | null;
          created_at: string;
          id: string;
          is_active: boolean;
          latitude: number | null;
          longitude: number | null;
          name: string;
          short_name: string | null;
          slug: string;
          state: string | null;
          timezone: string;
          updated_at: string;
          yard_boundary_m: number;
        };
        ComputedFields: never;
        Insert: {
          city?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          latitude?: number | null;
          longitude?: number | null;
          name: string;
          short_name?: string | null;
          slug: string;
          state?: string | null;
          timezone?: string;
          updated_at?: string;
          yard_boundary_m?: number;
        };
        Update: {
          city?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          latitude?: number | null;
          longitude?: number | null;
          name?: string;
          short_name?: string | null;
          slug?: string;
          state?: string | null;
          timezone?: string;
          updated_at?: string;
          yard_boundary_m?: number;
        };
        Relationships: [];
      };
      app_config: {
        Row: {
          android_update_url: string | null;
          app_locked: boolean;
          gate_message: string | null;
          gate_title: string | null;
          id: boolean;
          ios_update_url: string | null;
          min_android_build: number | null;
          min_android_version: string | null;
          min_ios_build: number | null;
          min_ios_version: string | null;
          update_message: string | null;
          update_title: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          android_update_url?: string | null;
          app_locked?: boolean;
          gate_message?: string | null;
          gate_title?: string | null;
          id?: boolean;
          ios_update_url?: string | null;
          min_android_build?: number | null;
          min_android_version?: string | null;
          min_ios_build?: number | null;
          min_ios_version?: string | null;
          update_message?: string | null;
          update_title?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          android_update_url?: string | null;
          app_locked?: boolean;
          gate_message?: string | null;
          gate_title?: string | null;
          id?: boolean;
          ios_update_url?: string | null;
          min_android_build?: number | null;
          min_android_version?: string | null;
          min_ios_build?: number | null;
          min_ios_version?: string | null;
          update_message?: string | null;
          update_title?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'app_config_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      app_owners: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          id: string;
          reason: string | null;
          revoked_at: string | null;
          revoked_by: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'app_owners_granted_by_fkey';
            columns: ['granted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'app_owners_revoked_by_fkey';
            columns: ['revoked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'app_owners_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      university_admins: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          id: string;
          revoked_at: string | null;
          revoked_by: string | null;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          university_id: string;
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'university_admins_granted_by_fkey';
            columns: ['granted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'university_admins_revoked_by_fkey';
            columns: ['revoked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'university_admins_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'university_admins_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      university_announcements: {
        Row: {
          audience: Database['public']['Enums']['account_type'][];
          author_id: string | null;
          body: string;
          created_at: string;
          id: string;
          recipient_count: number;
          title: string;
          university_id: string;
          withdraw_reason: string | null;
          withdrawn_at: string | null;
          withdrawn_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          audience?: Database['public']['Enums']['account_type'][];
          author_id?: string | null;
          body: string;
          created_at?: string;
          id?: string;
          recipient_count?: number;
          title: string;
          university_id: string;
          withdraw_reason?: string | null;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
        };
        Update: {
          audience?: Database['public']['Enums']['account_type'][];
          author_id?: string | null;
          body?: string;
          created_at?: string;
          id?: string;
          recipient_count?: number;
          title?: string;
          university_id?: string;
          withdraw_reason?: string | null;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'university_announcements_author_id_fkey';
            columns: ['author_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'university_announcements_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'university_announcements_withdrawn_by_fkey';
            columns: ['withdrawn_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      university_email_rules: {
        Row: {
          account_type: Database['public']['Enums']['account_type'];
          created_at: string;
          domain: string;
          example: string;
          id: string;
          required_local_suffix: string | null;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_type: Database['public']['Enums']['account_type'];
          created_at?: string;
          domain: string;
          example: string;
          id?: string;
          required_local_suffix?: string | null;
          university_id: string;
        };
        Update: {
          account_type?: Database['public']['Enums']['account_type'];
          created_at?: string;
          domain?: string;
          example?: string;
          id?: string;
          required_local_suffix?: string | null;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'university_email_rules_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      university_organization_limits: {
        Row: {
          max_officers_per_organization: number;
          max_organizations_per_active_member: number;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          max_officers_per_organization?: number;
          max_organizations_per_active_member?: number;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          max_officers_per_organization?: number;
          max_organizations_per_active_member?: number;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'university_organization_limits_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: true;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      user_blocks: {
        Row: {
          blocked_id: string;
          blocker_id: string;
          created_at: string;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          blocked_id: string;
          blocker_id: string;
          created_at?: string;
          university_id: string;
        };
        Update: {
          blocked_id?: string;
          blocker_id?: string;
          created_at?: string;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_blocks_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_blocks_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_blocks_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      user_permission_grants: {
        Row: {
          expires_at: string | null;
          granted_at: string;
          granted_by: string | null;
          id: string;
          permission: string;
          revoked_at: string | null;
          revoked_by: string | null;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          expires_at?: string | null;
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          permission: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          university_id: string;
          user_id: string;
        };
        Update: {
          expires_at?: string | null;
          granted_at?: string;
          granted_by?: string | null;
          id?: string;
          permission?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_permission_grants_granted_by_fkey';
            columns: ['granted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_permission_grants_permission_fkey';
            columns: ['permission'];
            isOneToOne: false;
            referencedRelation: 'permissions';
            referencedColumns: ['key'];
          },
          {
            foreignKeyName: 'user_permission_grants_revoked_by_fkey';
            columns: ['revoked_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_permission_grants_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_permission_grants_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_bids: {
        Row: {
          amount_cents: number;
          bidder_id: string;
          created_at: string;
          id: string;
          listing_id: string;
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          bidder_id: string;
          created_at?: string;
          id?: string;
          listing_id: string;
          university_id: string;
        };
        Update: {
          amount_cents?: number;
          bidder_id?: string;
          created_at?: string;
          id?: string;
          listing_id?: string;
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_bids_bidder_id_fkey';
            columns: ['bidder_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_bids_listing_id_fkey';
            columns: ['listing_id'];
            isOneToOne: false;
            referencedRelation: 'yard_listings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_bids_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_categories: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          is_active: boolean;
          kind: Database['public']['Enums']['yard_listing_kind'];
          name: string;
          slug: string;
          sort_order: number;
          university_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          kind: Database['public']['Enums']['yard_listing_kind'];
          name: string;
          slug: string;
          sort_order?: number;
          university_id?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: Database['public']['Enums']['yard_listing_kind'];
          name?: string;
          slug?: string;
          sort_order?: number;
          university_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_categories_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_categories_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_listings: {
        Row: {
          appeal_note: string | null;
          appealed_at: string | null;
          auction_ends_at: string | null;
          auction_reopen_count: number;
          bid_count: number;
          bid_increment_cents: number;
          category_id: string;
          closed_at: string | null;
          condition: Database['public']['Enums']['yard_item_condition'] | null;
          created_at: string;
          current_bid_cents: number | null;
          description: string;
          exchange_type: Database['public']['Enums']['yard_exchange_type'];
          id: string;
          kind: Database['public']['Enums']['yard_listing_kind'];
          meetup_spot_id: string | null;
          meetup_latitude: number | null;
          meetup_longitude: number | null;
          meetup_place: string | null;
          moderation_note: string | null;
          opening_bid_cents: number | null;
          original_ends_at: string | null;
          photo_paths: string[];
          price_cents: number | null;
          published_at: string | null;
          rejection_reason: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          screening: NonNullable<Json>;
          seller_id: string;
          seller_kind: string;
          service_terms: string | null;
          status: Database['public']['Enums']['yard_listing_status'];
          submitted_at: string | null;
          title: string;
          trade_preference: string | null;
          under_review_at: string | null;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          appeal_note?: string | null;
          appealed_at?: string | null;
          auction_ends_at?: string | null;
          auction_reopen_count?: number;
          bid_count?: number;
          bid_increment_cents?: number;
          category_id: string;
          closed_at?: string | null;
          condition?: Database['public']['Enums']['yard_item_condition'] | null;
          created_at?: string;
          current_bid_cents?: number | null;
          description: string;
          exchange_type: Database['public']['Enums']['yard_exchange_type'];
          id?: string;
          kind: Database['public']['Enums']['yard_listing_kind'];
          meetup_spot_id?: string | null;
          meetup_latitude?: number | null;
          meetup_longitude?: number | null;
          meetup_place?: string | null;
          moderation_note?: string | null;
          opening_bid_cents?: number | null;
          original_ends_at?: string | null;
          photo_paths?: string[];
          price_cents?: number | null;
          published_at?: string | null;
          rejection_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          screening?: NonNullable<Json>;
          seller_id: string;
          seller_kind?: string;
          service_terms?: string | null;
          status?: Database['public']['Enums']['yard_listing_status'];
          submitted_at?: string | null;
          title: string;
          trade_preference?: string | null;
          under_review_at?: string | null;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          appeal_note?: string | null;
          appealed_at?: string | null;
          auction_ends_at?: string | null;
          auction_reopen_count?: number;
          bid_count?: number;
          bid_increment_cents?: number;
          category_id?: string;
          closed_at?: string | null;
          condition?: Database['public']['Enums']['yard_item_condition'] | null;
          created_at?: string;
          current_bid_cents?: number | null;
          description?: string;
          exchange_type?: Database['public']['Enums']['yard_exchange_type'];
          id?: string;
          kind?: Database['public']['Enums']['yard_listing_kind'];
          meetup_spot_id?: string | null;
          meetup_latitude?: number | null;
          meetup_longitude?: number | null;
          meetup_place?: string | null;
          moderation_note?: string | null;
          opening_bid_cents?: number | null;
          original_ends_at?: string | null;
          photo_paths?: string[];
          price_cents?: number | null;
          published_at?: string | null;
          rejection_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          screening?: NonNullable<Json>;
          seller_id?: string;
          seller_kind?: string;
          service_terms?: string | null;
          status?: Database['public']['Enums']['yard_listing_status'];
          submitted_at?: string | null;
          title?: string;
          trade_preference?: string | null;
          under_review_at?: string | null;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_listings_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'yard_categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_listings_meetup_spot_id_fkey';
            columns: ['meetup_spot_id'];
            isOneToOne: false;
            referencedRelation: 'yard_meetup_spots';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_listings_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_listings_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_listings_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_meetup_spots: {
        Row: {
          created_at: string;
          created_by: string | null;
          details: string;
          id: string;
          is_active: boolean;
          latitude: number;
          longitude: number;
          name: string;
          radius_m: number;
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          details?: string;
          id?: string;
          is_active?: boolean;
          latitude: number;
          longitude: number;
          name: string;
          radius_m?: number;
          university_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          details?: string;
          id?: string;
          is_active?: boolean;
          latitude?: number;
          longitude?: number;
          name?: string;
          radius_m?: number;
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_meetup_spots_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_meetup_spots_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_offers: {
        Row: {
          amount_cents: number | null;
          buyer_arrived_at: string | null;
          buyer_id: string;
          closed_at: string | null;
          created_at: string;
          id: string;
          kind: Database['public']['Enums']['yard_offer_kind'];
          listing_id: string;
          meetup_at: string | null;
          meetup_latitude: number | null;
          meetup_longitude: number | null;
          meetup_place: string | null;
          meetup_radius_m: number | null;
          meetup_spot_id: string | null;
          offer_text: string | null;
          responded_at: string | null;
          seller_arrived_at: string | null;
          status: Database['public']['Enums']['yard_offer_status'];
          university_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_cents?: number | null;
          buyer_arrived_at?: string | null;
          buyer_id: string;
          closed_at?: string | null;
          created_at?: string;
          id?: string;
          kind: Database['public']['Enums']['yard_offer_kind'];
          listing_id: string;
          meetup_at?: string | null;
          meetup_latitude?: number | null;
          meetup_longitude?: number | null;
          meetup_place?: string | null;
          meetup_radius_m?: number | null;
          meetup_spot_id?: string | null;
          offer_text?: string | null;
          responded_at?: string | null;
          seller_arrived_at?: string | null;
          status?: Database['public']['Enums']['yard_offer_status'];
          university_id: string;
          updated_at?: string;
        };
        Update: {
          amount_cents?: number | null;
          buyer_arrived_at?: string | null;
          buyer_id?: string;
          closed_at?: string | null;
          created_at?: string;
          id?: string;
          kind?: Database['public']['Enums']['yard_offer_kind'];
          listing_id?: string;
          meetup_at?: string | null;
          meetup_latitude?: number | null;
          meetup_longitude?: number | null;
          meetup_place?: string | null;
          meetup_radius_m?: number | null;
          meetup_spot_id?: string | null;
          offer_text?: string | null;
          responded_at?: string | null;
          seller_arrived_at?: string | null;
          status?: Database['public']['Enums']['yard_offer_status'];
          university_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_offers_buyer_id_fkey';
            columns: ['buyer_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_offers_listing_id_fkey';
            columns: ['listing_id'];
            isOneToOne: false;
            referencedRelation: 'yard_listings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_offers_meetup_spot_id_fkey';
            columns: ['meetup_spot_id'];
            isOneToOne: false;
            referencedRelation: 'yard_meetup_spots';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_offers_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_reports: {
        Row: {
          created_at: string;
          details: string;
          id: string;
          listing_excerpt: string | null;
          listing_id: string | null;
          reason: Database['public']['Enums']['yard_report_reason'];
          reporter_id: string | null;
          resolution_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          seller_id: string | null;
          status: Database['public']['Enums']['report_status'];
          university_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          details?: string;
          id?: string;
          listing_excerpt?: string | null;
          listing_id?: string | null;
          reason: Database['public']['Enums']['yard_report_reason'];
          reporter_id?: string | null;
          resolution_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          seller_id?: string | null;
          status?: Database['public']['Enums']['report_status'];
          university_id: string;
        };
        Update: {
          created_at?: string;
          details?: string;
          id?: string;
          listing_excerpt?: string | null;
          listing_id?: string | null;
          reason?: Database['public']['Enums']['yard_report_reason'];
          reporter_id?: string | null;
          resolution_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          seller_id?: string | null;
          status?: Database['public']['Enums']['report_status'];
          university_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_reports_listing_id_fkey';
            columns: ['listing_id'];
            isOneToOne: false;
            referencedRelation: 'yard_listings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_reports_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_reports_seller_id_fkey';
            columns: ['seller_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_reports_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_restrictions: {
        Row: {
          automatic: boolean;
          created_at: string;
          created_by: string | null;
          ends_at: string | null;
          id: string;
          lift_note: string | null;
          lifted_at: string | null;
          lifted_by: string | null;
          reason: string;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          automatic?: boolean;
          created_at?: string;
          created_by?: string | null;
          ends_at?: string | null;
          id?: string;
          lift_note?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason: string;
          university_id: string;
          user_id: string;
        };
        Update: {
          automatic?: boolean;
          created_at?: string;
          created_by?: string | null;
          ends_at?: string | null;
          id?: string;
          lift_note?: string | null;
          lifted_at?: string | null;
          lifted_by?: string | null;
          reason?: string;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_restrictions_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_restrictions_lifted_by_fkey';
            columns: ['lifted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_restrictions_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_restrictions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      yard_strikes: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          listing_id: string | null;
          university_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          listing_id?: string | null;
          university_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          listing_id?: string | null;
          university_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'yard_strikes_university_id_fkey';
            columns: ['university_id'];
            isOneToOne: false;
            referencedRelation: 'universities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'yard_strikes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_organization_officer: {
        Args: { p_organization_id: string; p_username: string };
        Returns: {
          added_by: string | null;
          created_at: string;
          organization_id: string;
          role: string;
          user_id: string;
        };
        SetofOptions: {
          from: '*';
          to: 'organization_members';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_alumni_memberships: {
        Args: { p_include_ended?: boolean };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          display_name: string;
          end_reason: string;
          ended_at: string;
          ends_at: string;
          graduation_year: number;
          granted_by_name: string;
          id: string;
          reason: string;
          source: string;
          starts_at: string;
          status: string;
          user_id: string;
        }[];
      };
      admin_announcements: { Args: { p_limit?: number }; Returns: Json };
      admin_audit_log: {
        Args: { p_before_id?: number; p_category?: string; p_limit?: number };
        Returns: {
          action: string;
          actor_id: string;
          actor_name: string;
          created_at: string;
          id: number;
          metadata: Json;
          subject_name: string;
          target_id: string;
          target_table: string;
        }[];
      };
      admin_change_account_type: {
        Args: {
          p_account_type: Database['public']['Enums']['account_type'];
          p_reason: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      admin_event_list: {
        Args: {
          p_limit?: number;
          p_offset?: number;
          p_scope?: string;
          p_search?: string;
        };
        Returns: {
          capacity: number;
          check_ins: number;
          ends_at: string;
          featured: boolean;
          has_check_in_area: boolean;
          host_kind: Database['public']['Enums']['event_host_kind'];
          host_name: string;
          id: string;
          location_name: string;
          organization_name: string;
          pending_check_ins: number;
          registrations: number;
          removed_check_ins: number;
          starts_at: string;
          status: Database['public']['Enums']['event_status'];
          title: string;
          total_count: number;
        }[];
      };
      admin_grant_permission: {
        Args: {
          p_expires_at: string;
          p_permission: string;
          p_reason: string;
          p_user_id: string;
        };
        Returns: string;
      };
      admin_list_members: {
        Args: {
          p_account_type?: Database['public']['Enums']['account_type'];
          p_admins_only?: boolean;
          p_limit?: number;
          p_offset?: number;
          p_search?: string;
          p_status?: Database['public']['Enums']['verification_status'];
        };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string;
          created_at: string;
          display_name: string;
          email: string;
          graduation_year: number;
          grant_count: number;
          id: string;
          is_admin: boolean;
          is_owner: boolean;
          job_title: string;
          total_count: number;
          username: string;
          verification_status: Database['public']['Enums']['verification_status'];
        }[];
      };
      admin_member: { Args: { p_user_id: string }; Returns: Json };
      admin_push_delivery_summary: { Args: { p_days?: number }; Returns: Json };
      admin_revoke_permission: {
        Args: { p_grant_id: string; p_reason: string };
        Returns: undefined;
      };
      admin_set_active_alum: {
        Args: {
          p_active: boolean;
          p_ends_at: string;
          p_reason: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      admin_set_university_admin: {
        Args: { p_make: boolean; p_reason: string; p_user_id: string };
        Returns: undefined;
      };
      admin_set_verification: {
        Args: { p_reason: string; p_user_id: string; p_verified: boolean };
        Returns: undefined;
      };
      alumni_engagement_analytics: { Args: { p_days?: number }; Returns: Json };
      alumni_hub: { Args: Record<PropertyKey, never>; Returns: Json };
      alumni_network: {
        Args: {
          p_class_year?: number;
          p_industry?: string;
          p_limit?: number;
          p_offset?: number;
          p_search?: string;
        };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string;
          current_city: string;
          degree: string;
          display_name: string;
          employer: string;
          graduation_year: number;
          industry: string;
          is_me: boolean;
          major: string;
          position: string;
          total_count: number;
          user_id: string;
        }[];
      };
      attendance_corrections: {
        Args: { p_event_id: string };
        Returns: {
          action: string;
          actor_name: string;
          created_at: string;
          id: number;
          member_name: string;
          reason: string;
        }[];
      };
      billing_prepare_session:
        | { Args: { p_kind: string; p_user_id: string }; Returns: Json }
        | {
            Args: { p_kind: string; p_plan: string; p_user_id: string };
            Returns: Json;
          };
      billing_save_customer: {
        Args: { p_customer_id: string; p_user_id: string };
        Returns: string;
      };
      campus_feed: {
        Args: { p_limit?: number; p_offset?: number; p_scope?: string };
        Returns: {
          post_id: string;
          reason: string;
        }[];
      };
      check_in: {
        Args: {
          p_accuracy_m: number;
          p_event_id: string;
          p_latitude: number;
          p_longitude: number;
          p_mocked?: boolean;
          p_source?: string;
        };
        Returns: {
          checked_in_at: string;
          distance_m: number;
          outcome: string;
          radius_m: number;
        }[];
      };
      check_signup_email: {
        Args: {
          p_account_type: Database['public']['Enums']['account_type'];
          p_email: string;
          p_university_id: string;
        };
        Returns: boolean;
      };
      dashboard_overview: { Args: Record<PropertyKey, never>; Returns: Json };
      delete_my_account: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      export_my_data: { Args: Record<PropertyKey, never>; Returns: Json };
      friend_finder_candidates: {
        Args: { p_limit?: number };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          ask_me_about: string;
          avatar_path: string;
          class_year: number;
          display_name: string;
          interests: string[];
          intro: string;
          major: string;
          remaining: number;
          same_class_year: boolean;
          shared_events: string[];
          shared_interests: string[];
          university_name: string;
          user_id: string;
          verified: boolean;
        }[];
      };
      friend_finder_reset_passes: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      friend_finder_swipe: {
        Args: { p_action: string; p_user_id: string };
        Returns: {
          connection_id: string;
          result: string;
        }[];
      };
      get_app_config: { Args: Record<PropertyKey, never>; Returns: Json };
      hype_man_begin_turn: {
        Args: { p_conversation_id: string; p_message: string };
        Returns: Json;
      };
      hype_man_event: {
        Args: { p_event_id: string };
        Returns: {
          cancellation_reason: string;
          capacity: number;
          category: string;
          description: string;
          ends_at: string;
          going_count: number;
          has_check_in_area: boolean;
          host_name: string;
          i_am_going: boolean;
          id: string;
          is_school_event: boolean;
          location_address: string;
          location_name: string;
          organization_name: string;
          registration_required: boolean;
          spots_left: number;
          starts_at: string;
          status: string;
          tags: string[];
          ticket_url: string;
          time_zone: string;
          title: string;
        }[];
      };
      hype_man_events: {
        Args: {
          p_category?: string;
          p_limit?: number;
          p_query?: string;
          p_window?: string;
        };
        Returns: {
          capacity: number;
          category: string;
          ends_at: string;
          going_count: number;
          happening_now: boolean;
          host_name: string;
          id: string;
          is_school_event: boolean;
          location_address: string;
          location_name: string;
          organization_name: string;
          registration_required: boolean;
          starts_at: string;
          status: string;
          time_zone: string;
          title: string;
        }[];
      };
      hype_man_finish_turn: {
        Args: {
          p_answer?: Json;
          p_content?: string;
          p_error_code?: string;
          p_flags?: string[];
          p_input_tokens?: number;
          p_model?: string;
          p_output_tokens?: number;
          p_provider?: string;
          p_request_id: string;
          p_status: string;
          p_tool_calls?: number;
        };
        Returns: Json;
      };
      hype_man_my_plans: { Args: Record<PropertyKey, never>; Returns: Json };
      hype_man_organizations: {
        Args: { p_limit?: number; p_query?: string };
        Returns: {
          category: string;
          description: string;
          id: string;
          is_school: boolean;
          name: string;
          next_event_at: string;
          next_event_title: string;
          posts_last_30d: number;
          time_zone: string;
          upcoming_events: number;
        }[];
      };
      hype_man_popular_events: {
        Args: { p_days?: number; p_limit?: number };
        Returns: {
          capacity: number;
          ends_at: string;
          going_count: number;
          going_last_48h: number;
          host_name: string;
          id: string;
          is_school_event: boolean;
          like_count: number;
          location_name: string;
          percent_full: number;
          score: number;
          starts_at: string;
          time_zone: string;
          title: string;
        }[];
      };
      hype_man_viewer: { Args: Record<PropertyKey, never>; Returns: Json };
      hype_man_weather_point: {
        Args: { p_id?: string; p_kind?: string };
        Returns: {
          ends_at: string;
          latitude: number;
          longitude: number;
          place: string;
          source: string;
          starts_at: string;
          time_zone: string;
          title: string;
        }[];
      };
      invite_to_event: {
        Args: { p_event_id: string; p_recipient_ids: string[] };
        Returns: number;
      };
      list_open_reports: {
        Args: Record<PropertyKey, never>;
        Returns: {
          context_excerpt: string;
          details: string[];
          event_id: string;
          event_starts_at: string;
          event_status: Database['public']['Enums']['event_status'];
          event_title: string;
          first_reported_at: string;
          hype_man_message_id: string;
          post_excerpt: string;
          post_id: string;
          post_under_review: boolean;
          prior_actions_90d: number;
          reasons: Database['public']['Enums']['report_reason'][];
          report_count: number;
          report_ids: string[];
          reported_user_id: string;
          reported_user_is_admin: boolean;
          reported_user_name: string;
          reported_user_suspended: boolean;
          target_kind: string;
        }[];
      };
      list_pending_active_member_applications: {
        Args: Record<PropertyKey, never>;
        Returns: {
          applicant_email: string;
          applicant_id: string;
          applicant_name: string;
          applicant_role_title: string;
          applicant_type: Database['public']['Enums']['account_type'];
          application_id: string;
          contact_email: string;
          created_at: string;
          description: string;
          organization_category: string;
          organization_name: string;
        }[];
      };
      list_pending_affiliations: {
        Args: Record<PropertyKey, never>;
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          created_at: string;
          display_name: string;
          email: string;
          email_confirmed: boolean;
          graduation_year: number;
          job_title: string;
          user_id: string;
        }[];
      };
      list_pending_manual_attendance: {
        Args: Record<PropertyKey, never>;
        Returns: {
          account_email: string;
          account_type: Database['public']['Enums']['account_type'];
          attendance_id: string;
          class_year: number;
          display_name: string;
          event_id: string;
          event_starts_at: string;
          event_title: string;
          full_name: string;
          reason: string;
          requested_at: string;
          student_email: string;
          user_id: string;
        }[];
      };
      list_pending_organization_contacts: {
        Args: Record<PropertyKey, never>;
        Returns: {
          contact_email: string;
          instagram_handle: string;
          organization_id: string;
          organization_name: string;
          submitted_at: string;
          website_url: string;
        }[];
      };
      manual_check_in: {
        Args: {
          p_class_year: number;
          p_event_id: string;
          p_full_name: string;
          p_reason: string;
          p_student_email: string;
        };
        Returns: {
          attendance_id: string;
          outcome: string;
        }[];
      };
      mark_all_notifications_read: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      moderate_report: {
        Args: {
          p_action: string;
          p_note?: string;
          p_report_id: string;
          p_suspend_days?: number;
        };
        Returns: number;
      };
      moderation_lift_suspension: {
        Args: { p_note: string; p_suspension_id: string };
        Returns: undefined;
      };
      moderation_suspend_member: {
        Args: { p_days: number; p_reason: string; p_user_id: string };
        Returns: string;
      };
      moderation_suspensions: {
        Args: { p_include_ended?: boolean };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          active: boolean;
          created_at: string;
          created_by_name: string;
          display_name: string;
          ends_at: string;
          id: string;
          lift_note: string;
          lifted_at: string;
          reason: string;
          user_id: string;
        }[];
      };
      my_account_standing: { Args: Record<PropertyKey, never>; Returns: Json };
      my_active_member_status: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      my_blocked_members: {
        Args: Record<PropertyKey, never>;
        Returns: {
          avatar_path: string;
          blocked_at: string;
          display_name: string;
          user_id: string;
        }[];
      };
      my_connections: {
        Args: Record<PropertyKey, never>;
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string;
          connection_id: string;
          created_at: string;
          display_name: string;
          major: string;
          shared_events: string[];
          user_id: string;
        }[];
      };
      my_connections_with_events: {
        Args: Record<PropertyKey, never>;
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string | null;
          connected_at: string;
          connection_id: string;
          display_name: string;
          graduation_year: number | null;
          major: string | null;
          upcoming_events: Json;
          user_id: string;
          username: string | null;
        }[];
      };
      moderate_held_post: {
        Args: { p_action: string; p_note?: string; p_post_id: string };
        Returns: string;
      };
      my_event_analytics: { Args: Record<PropertyKey, never>; Returns: Json };
      my_organization_limits: {
        Args: Record<PropertyKey, never>;
        Returns: {
          max_officers: number;
          max_organizations: number;
        }[];
      };
      my_organizations: {
        Args: Record<PropertyKey, never>;
        Returns: {
          category: string;
          created_at: string;
          description: string;
          id: string;
          kind: Database['public']['Enums']['event_host_kind'];
          logo_path: string | null;
          name: string;
          owner_id: string;
          status: string;
          suspended_at: string | null;
          suspended_reason: string | null;
          university_id: string;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'organizations';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      my_permissions: {
        Args: Record<PropertyKey, never>;
        Returns: {
          permission: string;
        }[];
      };
      my_roles: {
        Args: Record<PropertyKey, never>;
        Returns: {
          role: Database['public']['Enums']['app_role'];
        }[];
      };
      owner_set_app_owner: {
        Args: {
          p_make: boolean;
          p_reason: string;
          p_user_id: string;
        };
        Returns: undefined;
      };
      my_post_likes: { Args: { p_post_ids: string[] }; Returns: string[] };
      next_door_events: {
        Args: {
          p_event_id?: string;
          p_kind?: string;
          p_nearby_id?: string;
          p_radius_miles?: number;
        };
        Returns: {
          description: string;
          ends_at: string;
          going_count: number;
          host_name: string;
          id: string;
          image_path: string;
          kind: string;
          like_count: number;
          liked: boolean;
          location_address: string;
          location_name: string;
          nearby_university_id: string;
          source_url: string;
          starts_at: string;
          tags: string[];
          time_zone: string;
          title: string;
          university_name: string;
        }[];
      };
      next_door_universities: {
        Args: { p_radius_miles?: number };
        Returns: {
          city: string;
          distance_miles: number;
          event_count: number;
          id: string;
          latitude: number;
          linked_university_id: string;
          longitude: number;
          name: string;
          on_get_active: boolean;
          state: string;
          website_url: string;
        }[];
      };
      organization_analytics: {
        Args: { p_organization_id: string };
        Returns: Json;
      };
      organization_officer_limit: {
        Args: { p_organization_id: string };
        Returns: number;
      };
      organization_officers: {
        Args: { p_organization_id: string };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string;
          display_name: string;
          role: string;
          user_id: string;
          username: string;
        }[];
      };
      recommended_events: {
        Args: { p_limit?: number };
        Returns: {
          alumni_event: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          capacity: number | null;
          category: string;
          created_at: string;
          created_by: string | null;
          description: string;
          ends_at: string;
          going_count: number;
          host_kind: Database['public']['Enums']['event_host_kind'];
          host_name: string;
          id: string;
          image_path: string | null;
          location_address: string | null;
          location_latitude: number | null;
          location_longitude: number | null;
          location_name: string;
          organization_id: string | null;
          published_at: string | null;
          registration_required: boolean;
          rescheduled_at: string | null;
          reunion_class_year: number | null;
          share_with_other_campuses: boolean;
          starts_at: string;
          status: Database['public']['Enums']['event_status'];
          tags: string[];
          song_apple_music_url: string | null;
          song_artist: string | null;
          song_artwork_url: string | null;
          song_name: string | null;
          song_preview_url: string | null;
          song_spotify_url: string | null;
          song_youtube_music_url: string | null;
          song_track_id: number | null;
          ticket_url: string | null;
          title: string;
          under_review_at: string | null;
          university_id: string;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'events';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      record_activity: { Args: Record<PropertyKey, never>; Returns: undefined };
      register_push_token: {
        Args: { p_platform: string; p_token: string };
        Returns: string;
      };
      reinstate_attendance: {
        Args: { p_attendance_id: string; p_reason: string };
        Returns: undefined;
      };
      post_review_queue: {
        Args: never;
        Returns: {
          author_id: string;
          author_name: string;
          body: string;
          created_at: string;
          image_path: string | null;
          moderation_status: string;
          organization_name: string | null;
          post_id: string;
          queue_reason: string;
          rejection_reason: string | null;
          screening: Json;
          submitted_at: string | null;
        }[];
      };
      post_submit_screening: {
        Args: { p_post_id: string };
        Returns: Json;
      };
      report_content: {
        Args: {
          p_details?: string;
          p_event_id?: string;
          p_hype_man_message_id?: string;
          p_post_id?: string;
          p_reason: Database['public']['Enums']['report_reason'];
          p_user_id?: string;
        };
        Returns: string;
      };
      resolve_report: {
        Args: { p_action: string; p_note?: string; p_report_id: string };
        Returns: number;
      };
      review_active_member_application: {
        Args: { p_application_id: string; p_approve: boolean; p_notes?: string };
        Returns: {
          applicant_id: string;
          applicant_role_title: string;
          contact_email: string | null;
          created_at: string;
          description: string;
          id: string;
          organization_category: string;
          organization_name: string;
          review_notes: string | null;
          reviewed_at: string | null;
          reviewer_id: string | null;
          status: Database['public']['Enums']['application_status'];
          university_id: string;
          updated_at: string;
        };
        SetofOptions: {
          from: '*';
          to: 'active_member_applications';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      review_affiliation: {
        Args: { p_approve: boolean; p_note?: string; p_user_id: string };
        Returns: {
          account_type: Database['public']['Enums']['account_type'];
          avatar_path: string | null;
          bio: string;
          created_at: string;
          display_name: string;
          graduation_year: number | null;
          id: string;
          job_title: string | null;
          major: string | null;
          university_id: string | null;
          updated_at: string;
          username: string | null;
          verification_note: string | null;
          verification_status: Database['public']['Enums']['verification_status'];
          verified_at: string | null;
        };
        SetofOptions: {
          from: '*';
          to: 'profiles';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      review_manual_attendance: {
        Args: { p_approve: boolean; p_attendance_id: string; p_note?: string };
        Returns: undefined;
      };
      review_organization_contact: {
        Args: {
          p_approve: boolean;
          p_organization_id: string;
          p_reason?: string;
        };
        Returns: {
          contact_email: string | null;
          instagram_handle: string | null;
          organization_id: string;
          review_reason: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          submitted_at: string;
          submitted_by: string | null;
          university_id: string;
          updated_at: string;
          website_url: string | null;
        };
        SetofOptions: {
          from: '*';
          to: 'organization_contacts';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      revoke_attendance: {
        Args: { p_attendance_id: string; p_reason: string };
        Returns: undefined;
      };
      search_campus: {
        Args: { p_limit?: number; p_offset?: number; p_query: string };
        Returns: {
          avatar_path: string;
          id: string;
          kind: string;
          subtitle: string;
          title: string;
        }[];
      };
      search_events: {
        Args: {
          p_category?: string;
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
          p_sort?: string;
          p_starts_after?: string;
          p_starts_before?: string;
          p_tags?: string[];
        };
        Returns: {
          alumni_event: boolean;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          capacity: number | null;
          category: string;
          created_at: string;
          created_by: string | null;
          description: string;
          ends_at: string;
          going_count: number;
          host_kind: Database['public']['Enums']['event_host_kind'];
          host_name: string;
          id: string;
          image_path: string | null;
          location_address: string | null;
          location_latitude: number | null;
          location_longitude: number | null;
          location_name: string;
          organization_id: string | null;
          published_at: string | null;
          registration_required: boolean;
          rescheduled_at: string | null;
          reunion_class_year: number | null;
          share_with_other_campuses: boolean;
          starts_at: string;
          status: Database['public']['Enums']['event_status'];
          tags: string[];
          song_apple_music_url: string | null;
          song_artist: string | null;
          song_artwork_url: string | null;
          song_name: string | null;
          song_preview_url: string | null;
          song_spotify_url: string | null;
          song_youtube_music_url: string | null;
          song_track_id: number | null;
          ticket_url: string | null;
          title: string;
          under_review_at: string | null;
          university_id: string;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'events';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      search_organizations: {
        Args: {
          p_category?: string;
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
        };
        Returns: {
          category: string;
          created_at: string;
          description: string;
          id: string;
          kind: Database['public']['Enums']['event_host_kind'];
          logo_path: string | null;
          name: string;
          owner_id: string;
          status: string;
          suspended_at: string | null;
          suspended_reason: string | null;
          university_id: string;
          updated_at: string;
        }[];
        SetofOptions: {
          from: '*';
          to: 'organizations';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      send_university_announcement: {
        Args: {
          p_audience?: Database['public']['Enums']['account_type'][];
          p_body: string;
          p_title: string;
        };
        Returns: Json;
      };
      share_post: {
        Args: { p_post_id: string; p_recipient_ids?: string[] };
        Returns: number;
      };
      stripe_apply_subscription:
        | {
            Args: {
              p_cancel_at_period_end: boolean;
              p_customer_id: string;
              p_ended_at: string;
              p_event_id: string;
              p_event_type: string;
              p_payment_failed?: boolean;
              p_period_end: string;
              p_started_at: string;
              p_status: string;
              p_subscription_id: string;
            };
            Returns: string;
          }
        | {
            Args: {
              p_cancel_at_period_end: boolean;
              p_customer_id: string;
              p_ended_at: string;
              p_event_id: string;
              p_event_type: string;
              p_payment_failed: boolean;
              p_period_end: string;
              p_plan: string;
              p_started_at: string;
              p_status: string;
              p_subscription_id: string;
            };
            Returns: string;
          };
      stripe_record_event: {
        Args: { p_event_id: string; p_event_type: string; p_outcome: string };
        Returns: string;
      };
      university_analytics: { Args: { p_days?: number }; Returns: Json };
      unregister_push_token: { Args: { p_token: string }; Returns: boolean };
      withdraw_university_announcement: {
        Args: { p_id: string; p_reason: string };
        Returns: undefined;
      };
      yard_active_restrictions: {
        Args: Record<PropertyKey, never>;
        Returns: {
          automatic: boolean;
          created_at: string;
          ends_at: string;
          id: string;
          member_name: string;
          reason: string;
          user_id: string;
        }[];
      };
      yard_appeal_listing: {
        Args: { p_listing_id: string; p_note: string };
        Returns: Database['public']['Enums']['yard_listing_status'];
      };
      yard_arrive: {
        Args: {
          p_accuracy_m: number;
          p_latitude: number;
          p_longitude: number;
          p_mocked?: boolean;
          p_offer_id: string;
        };
        Returns: {
          distance_m: number;
          outcome: string;
          radius_m: number;
        }[];
      };
      yard_browse: {
        Args: {
          p_category_id?: string;
          p_exchange_type?: Database['public']['Enums']['yard_exchange_type'];
          p_kind?: Database['public']['Enums']['yard_listing_kind'];
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
          p_sort?: string;
        };
        Returns: {
          auction_ends_at: string;
          bid_count: number;
          category_id: string;
          category_name: string;
          condition: Database['public']['Enums']['yard_item_condition'];
          current_bid_cents: number;
          exchange_type: Database['public']['Enums']['yard_exchange_type'];
          id: string;
          kind: Database['public']['Enums']['yard_listing_kind'];
          meetup_spot_name: string;
          opening_bid_cents: number;
          photo_path: string;
          price_cents: number;
          published_at: string;
          seller_account_type: Database['public']['Enums']['account_type'];
          seller_id: string;
          seller_name: string;
          title: string;
          trade_preference: string;
        }[];
      };
      yard_cancel_offer: {
        Args: { p_offer_id: string };
        Returns: Database['public']['Enums']['yard_offer_status'];
      };
      yard_complete_offer: {
        Args: { p_offer_id: string };
        Returns: Database['public']['Enums']['yard_offer_status'];
      };
      yard_finish_screening: {
        Args: { p_ai: Json; p_listing_id: string };
        Returns: Json;
      };
      yard_lift_restriction: {
        Args: { p_note?: string; p_restriction_id: string };
        Returns: undefined;
      };
      yard_limits: {
        Args: Record<PropertyKey, never>;
        Returns: {
          auction_max_days: number;
          auction_min_hours: number;
          auto_restriction_days: number;
          bids_per_hour: number;
          gps_accuracy_m: number;
          listings_per_day: number;
          max_photos: number;
          max_price_cents: number;
          offers_per_day: number;
          report_hide_threshold: number;
          reports_per_day: number;
          snipe_max_extension_minutes: number;
          snipe_window_minutes: number;
          strikes_for_restriction: number;
          submits_per_day: number;
        }[];
      };
      yard_listing: { Args: { p_listing_id: string }; Returns: Json };
      yard_listing_bids: {
        Args: { p_listing_id: string };
        Returns: {
          amount_cents: number;
          bidder_label: string;
          created_at: string;
          is_leading: boolean;
          is_mine: boolean;
        }[];
      };
      yard_listing_offers: {
        Args: { p_listing_id: string };
        Returns: {
          amount_cents: number;
          buyer_account_type: Database['public']['Enums']['account_type'];
          buyer_arrived_at: string;
          buyer_id: string;
          buyer_name: string;
          created_at: string;
          id: string;
          kind: Database['public']['Enums']['yard_offer_kind'];
          meetup_at: string;
          meetup_spot_id: string;
          meetup_spot_name: string;
          offer_text: string;
          seller_arrived_at: string;
          status: Database['public']['Enums']['yard_offer_status'];
        }[];
      };
      yard_make_offer: {
        Args: { p_listing_id: string; p_offer_text?: string };
        Returns: string;
      };
      yard_moderate_listing: {
        Args: { p_action: string; p_listing_id: string; p_note?: string };
        Returns: string[];
      };
      yard_my_activity: {
        Args: Record<PropertyKey, never>;
        Returns: {
          amount_cents: number;
          auction_ends_at: string;
          exchange_type: Database['public']['Enums']['yard_exchange_type'];
          is_leading: boolean;
          kind: string;
          listing_id: string;
          listing_status: Database['public']['Enums']['yard_listing_status'];
          listing_title: string;
          meetup_at: string;
          offer_id: string;
          offer_kind: Database['public']['Enums']['yard_offer_kind'];
          offer_status: Database['public']['Enums']['yard_offer_status'];
          photo_path: string;
          updated_at: string;
        }[];
      };
      yard_offer: { Args: { p_offer_id: string }; Returns: Json };
      yard_place_bid: {
        Args: { p_amount_cents: number; p_listing_id: string };
        Returns: Json;
      };
      yard_report_listing: {
        Args: {
          p_details?: string;
          p_listing_id: string;
          p_reason: Database['public']['Enums']['yard_report_reason'];
        };
        Returns: string;
      };
      yard_respond_offer: {
        Args: {
          p_accept: boolean;
          p_meetup_at?: string;
          p_meetup_latitude?: number;
          p_meetup_longitude?: number;
          p_meetup_place?: string;
          p_meetup_radius_m?: number;
          p_meetup_spot_id?: string;
          p_offer_id: string;
        };
        Returns: Database['public']['Enums']['yard_offer_status'];
      };
      yard_restrict_member: {
        Args: { p_days: number; p_reason: string; p_user_id: string };
        Returns: string;
      };
      yard_review_queue: {
        Args: Record<PropertyKey, never>;
        Returns: {
          appeal_note: string;
          category_name: string;
          description: string;
          exchange_type: Database['public']['Enums']['yard_exchange_type'];
          first_flagged_at: string;
          kind: Database['public']['Enums']['yard_listing_kind'];
          listing_id: string;
          photo_paths: string[];
          queue_reason: string;
          rejection_reason: string;
          report_count: number;
          report_details: string[];
          report_reasons: Database['public']['Enums']['yard_report_reason'][];
          screening: Json;
          seller_id: string;
          seller_name: string;
          seller_restricted: boolean;
          seller_strikes: number;
          status: Database['public']['Enums']['yard_listing_status'];
          title: string;
          under_review: boolean;
        }[];
      };
      yard_set_campus_boundary: { Args: { p_meters: number }; Returns: number };
      yard_submit_listing: { Args: { p_listing_id: string }; Returns: Json };
      yard_withdraw_listing: {
        Args: { p_listing_id: string };
        Returns: Database['public']['Enums']['yard_listing_status'];
      };
    };
    Enums: {
      account_type: 'student' | 'faculty' | 'staff' | 'active_member' | 'alumni' | 'active_alum';
      app_role:
        | 'student'
        | 'faculty'
        | 'staff'
        | 'active_member'
        | 'alumni'
        | 'active_alum'
        | 'university_admin'
        | 'owner';
      application_status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
      attendance_status: 'verified' | 'revoked' | 'pending';
      connection_status: 'pending' | 'accepted' | 'declined';
      event_host_kind: 'university' | 'member';
      event_status: 'draft' | 'published' | 'cancelled';
      notification_category:
        | 'account'
        | 'event_reminders'
        | 'attendance'
        | 'posts'
        | 'organizations'
        | 'event_changes'
        | 'university_announcements'
        | 'shared_posts'
        | 'hype_man'
        | 'friend_finder'
        | 'yard';
      post_share_channel: 'in_app' | 'external';
      report_reason:
        | 'spam'
        | 'harassment'
        | 'hate'
        | 'violence'
        | 'sexual_content'
        | 'self_harm'
        | 'misinformation'
        | 'impersonation'
        | 'other';
      report_status: 'open' | 'actioned' | 'dismissed';
      verification_status: 'unverified' | 'pending' | 'verified' | 'rejected';
      yard_exchange_type: 'sell' | 'trade' | 'service_exchange' | 'free' | 'auction';
      yard_item_condition: 'new' | 'like_new' | 'good' | 'fair' | 'for_parts';
      yard_listing_kind: 'item' | 'service';
      yard_listing_status:
        | 'draft'
        | 'screening'
        | 'pending_review'
        | 'active'
        | 'reserved'
        | 'completed'
        | 'ended'
        | 'withdrawn'
        | 'rejected'
        | 'removed';
      yard_offer_kind: 'request' | 'trade' | 'claim' | 'auction_win';
      yard_offer_status:
        'pending' | 'accepted' | 'declined' | 'withdrawn' | 'cancelled' | 'completed';
      yard_report_reason:
        | 'prohibited_item'
        | 'drugs'
        | 'weapons'
        | 'stolen_property'
        | 'fraud_scam'
        | 'counterfeit'
        | 'prohibited_exchange'
        | 'misleading'
        | 'harassment'
        | 'other';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      account_type: ['student', 'faculty', 'staff', 'active_member', 'alumni', 'active_alum'],
      app_role: [
        'student',
        'faculty',
        'staff',
        'active_member',
        'alumni',
        'active_alum',
        'university_admin',
        'owner',
      ],
      application_status: ['pending', 'approved', 'rejected', 'withdrawn'],
      attendance_status: ['verified', 'revoked', 'pending'],
      connection_status: ['pending', 'accepted', 'declined'],
      event_host_kind: ['university', 'member'],
      event_status: ['draft', 'published', 'cancelled'],
      notification_category: [
        'account',
        'event_reminders',
        'attendance',
        'posts',
        'organizations',
        'event_changes',
        'university_announcements',
        'shared_posts',
        'hype_man',
        'friend_finder',
        'yard',
      ],
      post_share_channel: ['in_app', 'external'],
      report_reason: [
        'spam',
        'harassment',
        'hate',
        'violence',
        'sexual_content',
        'self_harm',
        'misinformation',
        'impersonation',
        'other',
      ],
      report_status: ['open', 'actioned', 'dismissed'],
      verification_status: ['unverified', 'pending', 'verified', 'rejected'],
      yard_exchange_type: ['sell', 'trade', 'service_exchange', 'free', 'auction'],
      yard_item_condition: ['new', 'like_new', 'good', 'fair', 'for_parts'],
      yard_listing_kind: ['item', 'service'],
      yard_listing_status: [
        'draft',
        'screening',
        'pending_review',
        'active',
        'reserved',
        'completed',
        'ended',
        'withdrawn',
        'rejected',
        'removed',
      ],
      yard_offer_kind: ['request', 'trade', 'claim', 'auction_win'],
      yard_offer_status: ['pending', 'accepted', 'declined', 'withdrawn', 'cancelled', 'completed'],
      yard_report_reason: [
        'prohibited_item',
        'drugs',
        'weapons',
        'stolen_property',
        'fraud_scam',
        'counterfeit',
        'prohibited_exchange',
        'misleading',
        'harassment',
        'other',
      ],
    },
  },
} as const;

export type AccountType = Database['public']['Enums']['account_type'];
export type AppRole = Database['public']['Enums']['app_role'];
export type VerificationStatus = Database['public']['Enums']['verification_status'];
export type ApplicationStatus = Database['public']['Enums']['application_status'];

export type Profile = Tables<'profiles'>;
export type University = Tables<'universities'>;
export type UniversityEmailRule = Tables<'university_email_rules'>;
export type ActiveMemberApplication = Tables<'active_member_applications'>;
export type Interest = Tables<'interests'>;
export type Notification = Tables<'notifications'>;
export type NotificationCategory = Database['public']['Enums']['notification_category'];
export type NotificationPreference = Tables<'notification_preferences'>;
export type NotificationSettings = Tables<'notification_settings'>;
export type PushToken = Tables<'push_tokens'>;
export type UniversityAnnouncement = Tables<'university_announcements'>;
export type SearchResult = Database['public']['Functions']['search_campus']['Returns'][number];
export type EventStatus = Database['public']['Enums']['event_status'];
export type Event = Tables<'events'>;
export type EventRegistration = Tables<'event_registrations'>;
export type EventHostKind = Database['public']['Enums']['event_host_kind'];
export type EventReminderPreference = Tables<'event_reminder_preferences'>;
export type EventFeature = Tables<'event_features'>;
export type EventAttendance = Tables<'event_attendance'>;
export type EventGeofence = Tables<'event_geofences'>;
export type EventManualCheckIn = Tables<'event_manual_check_ins'>;
export type AttendanceStatus = Database['public']['Enums']['attendance_status'];
export type Organization = Tables<'organizations'>;
export type OrganizationMember = Tables<'organization_members'>;
export type OrganizationContact = Tables<'organization_contacts'>;
export type OrganizationOfficer =
  Database['public']['Functions']['organization_officers']['Returns'][number];
export type Post = Tables<'posts'>;
export type YardListing = Tables<'yard_listings'>;
export type YardListingKind = Database['public']['Enums']['yard_listing_kind'];
export type YardExchangeType = Database['public']['Enums']['yard_exchange_type'];
export type YardListingStatus = Database['public']['Enums']['yard_listing_status'];
export type YardItemCondition = Database['public']['Enums']['yard_item_condition'];
export type YardOfferKind = Database['public']['Enums']['yard_offer_kind'];
export type YardOfferStatus = Database['public']['Enums']['yard_offer_status'];
export type YardReportReason = Database['public']['Enums']['yard_report_reason'];
export type YardCategory = Tables<'yard_categories'>;
export type YardMeetupSpot = Tables<'yard_meetup_spots'>;
export type YardRestriction = Tables<'yard_restrictions'>;
export type YardBrowseRow = Database['public']['Functions']['yard_browse']['Returns'][number];
export type YardListingOfferRow =
  Database['public']['Functions']['yard_listing_offers']['Returns'][number];
export type YardBidRow = Database['public']['Functions']['yard_listing_bids']['Returns'][number];
export type YardActivityRow =
  Database['public']['Functions']['yard_my_activity']['Returns'][number];
export type YardQueueRow = Database['public']['Functions']['yard_review_queue']['Returns'][number];
export type YardRestrictionRow =
  Database['public']['Functions']['yard_active_restrictions']['Returns'][number];
export type UniversityOrganizationLimits = Tables<'university_organization_limits'>;
export type AdminMemberRow =
  Database['public']['Functions']['admin_list_members']['Returns'][number];
export type AdminEventRow = Database['public']['Functions']['admin_event_list']['Returns'][number];
export type AuditLogRow = Database['public']['Functions']['admin_audit_log']['Returns'][number];
export type AttendanceCorrectionRow =
  Database['public']['Functions']['attendance_corrections']['Returns'][number];
export type AlumniProfile = Tables<'alumni_profiles'>;
export type AlumniMembership = Tables<'alumni_memberships'>;
export type ActiveMemberMembership = Tables<'active_member_memberships'>;
export type AlumniNetworkRow = Database['public']['Functions']['alumni_network']['Returns'][number];
export type AdminAlumniMembershipRow =
  Database['public']['Functions']['admin_alumni_memberships']['Returns'][number];
