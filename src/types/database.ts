/**
 * Database types for the Supabase client.
 *
 * Hand-written for Phase 1 to mirror supabase/migrations exactly. Once a Supabase
 * project exists, regenerate with:
 *   npx supabase gen types typescript --project-id <ref> --schema public > src/types/database.ts
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type AccountType =
  'student' | 'faculty' | 'staff' | 'active_member' | 'alumni' | 'active_alum';

export type AppRole = AccountType | 'university_admin';

export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';

export type ApplicationStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

type Timestamp = string;

export interface Database {
  __InternalSupabase: { PostgrestVersion: '12' };
  public: {
    Tables: {
      universities: {
        Row: {
          id: string;
          name: string;
          short_name: string | null;
          slug: string;
          timezone: string;
          city: string | null;
          state: string | null;
          is_active: boolean;
          created_at: Timestamp;
          updated_at: Timestamp;
        };
        Insert: {
          id?: string;
          name: string;
          short_name?: string | null;
          slug: string;
          timezone?: string;
          city?: string | null;
          state?: string | null;
          is_active?: boolean;
        };
        Update: Partial<Database['public']['Tables']['universities']['Insert']>;
        Relationships: [];
      };
      university_email_domains: {
        Row: {
          university_id: string;
          domain: string;
          verifies: AccountType[];
          created_at: Timestamp;
        };
        Insert: { university_id: string; domain: string; verifies?: AccountType[] };
        Update: Partial<Database['public']['Tables']['university_email_domains']['Insert']>;
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          university_id: string | null;
          account_type: AccountType;
          verification_status: VerificationStatus;
          verified_at: Timestamp | null;
          display_name: string;
          username: string | null;
          avatar_path: string | null;
          bio: string;
          job_title: string | null;
          graduation_year: number | null;
          created_at: Timestamp;
          updated_at: Timestamp;
        };
        /** Profiles are created by a database trigger on sign-up; clients never insert. */
        Insert: never;
        /** Fields a user may edit on their own profile. Privileged fields are guarded in SQL. */
        Update: {
          university_id?: string | null;
          display_name?: string;
          username?: string | null;
          avatar_path?: string | null;
          bio?: string;
          job_title?: string | null;
          graduation_year?: number | null;
        };
        Relationships: [];
      };
      university_admins: {
        Row: {
          id: string;
          university_id: string;
          user_id: string;
          granted_by: string | null;
          granted_at: Timestamp;
          revoked_at: Timestamp | null;
          revoked_by: string | null;
        };
        Insert: { university_id: string; user_id: string; granted_by: string };
        Update: { revoked_at?: Timestamp | null; revoked_by?: string | null };
        Relationships: [];
      };
      permissions: {
        Row: { key: string; description: string; grantable: boolean };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      role_permissions: {
        Row: { role: AppRole; permission: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      user_permission_grants: {
        Row: {
          id: string;
          user_id: string;
          university_id: string;
          permission: string;
          granted_by: string | null;
          granted_at: Timestamp;
          expires_at: Timestamp | null;
          revoked_at: Timestamp | null;
          revoked_by: string | null;
        };
        Insert: {
          user_id: string;
          university_id: string;
          permission: string;
          granted_by: string;
          expires_at?: Timestamp | null;
        };
        Update: { revoked_at?: Timestamp | null; revoked_by?: string | null };
        Relationships: [];
      };
      active_member_applications: {
        Row: {
          id: string;
          applicant_id: string;
          university_id: string;
          organization_name: string;
          organization_category: string;
          applicant_role_title: string;
          description: string;
          contact_email: string | null;
          status: ApplicationStatus;
          reviewer_id: string | null;
          reviewed_at: Timestamp | null;
          review_notes: string | null;
          created_at: Timestamp;
          updated_at: Timestamp;
        };
        Insert: {
          applicant_id: string;
          university_id: string;
          organization_name: string;
          organization_category: string;
          applicant_role_title: string;
          description: string;
          contact_email?: string | null;
        };
        Update: {
          organization_name?: string;
          organization_category?: string;
          applicant_role_title?: string;
          description?: string;
          contact_email?: string | null;
          status?: 'pending' | 'withdrawn';
        };
        Relationships: [];
      };
      audit_log: {
        Row: {
          id: number;
          university_id: string | null;
          actor_id: string | null;
          action: string;
          target_table: string | null;
          target_id: string | null;
          metadata: Json;
          created_at: Timestamp;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      my_permissions: {
        Args: Record<PropertyKey, never>;
        Returns: { permission: string }[];
      };
      review_active_member_application: {
        Args: { p_application_id: string; p_approve: boolean; p_notes?: string | null };
        Returns: Database['public']['Tables']['active_member_applications']['Row'];
      };
    };
    Enums: {
      account_type: AccountType;
      app_role: AppRole;
      verification_status: VerificationStatus;
      application_status: ApplicationStatus;
    };
    CompositeTypes: Record<never, never>;
  };
}

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row'];

export type Profile = Tables<'profiles'>;
export type University = Tables<'universities'>;
