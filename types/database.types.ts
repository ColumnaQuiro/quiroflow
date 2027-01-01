export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      ai_assistant_connections: {
        Row: {
          account_id: string
          authorization_id: string
          client_id: string
          client_name: string | null
          created_at: string
          second_factor: boolean
          session_id: string | null
          team_member_id: string | null
          user_id: string
        }
        Insert: {
          account_id: string
          authorization_id: string
          client_id: string
          client_name?: string | null
          created_at?: string
          second_factor: boolean
          session_id?: string | null
          team_member_id?: string | null
          user_id: string
        }
        Update: {
          account_id?: string
          authorization_id?: string
          client_id?: string
          client_name?: string | null
          created_at?: string
          second_factor?: boolean
          session_id?: string | null
          team_member_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_assistant_connections_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_assistant_connections_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_assistant_requests: {
        Row: {
          account_id: string
          client_id: string
          client_name: string | null
          created_at: string
          duration_ms: number
          error_message: string | null
          id: number
          ok: boolean
          team_member_id: string | null
          tool: string
          user_id: string
        }
        Insert: {
          account_id: string
          client_id: string
          client_name?: string | null
          created_at?: string
          duration_ms: number
          error_message?: string | null
          id?: never
          ok: boolean
          team_member_id?: string | null
          tool: string
          user_id: string
        }
        Update: {
          account_id?: string
          client_id?: string
          client_name?: string | null
          created_at?: string
          duration_ms?: number
          error_message?: string | null
          id?: never
          ok?: boolean
          team_member_id?: string | null
          tool?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_assistant_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_assistant_requests_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage: {
        Row: {
          account_id: string | null
          cache_creation_input_tokens: number
          cache_read_input_tokens: number
          created_at: string
          feature: string
          id: number
          input_tokens: number
          model: string
          output_tokens: number
        }
        Insert: {
          account_id?: string | null
          cache_creation_input_tokens?: number
          cache_read_input_tokens?: number
          created_at?: string
          feature: string
          id?: never
          input_tokens?: number
          model: string
          output_tokens?: number
        }
        Update: {
          account_id?: string | null
          cache_creation_input_tokens?: number
          cache_read_input_tokens?: number
          created_at?: string
          feature?: string
          id?: never
          input_tokens?: number
          model?: string
          output_tokens?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      earlier_visit_offers: {
        Row: {
          account_id: string
          appointment_id: string
          closed_reason: string | null
          created_at: string
          id: string
          last_offered_at: string | null
          last_offered_starts_at: string | null
          last_offered_visit_at: string | null
          offer_expires_at: string | null
          offered_ends_at: string | null
          offered_practitioner_id: string | null
          offered_starts_at: string | null
          offers_made: number
          status: string
          updated_at: string
        }
        Insert: {
          account_id: string
          appointment_id: string
          closed_reason?: string | null
          created_at?: string
          id?: string
          last_offered_at?: string | null
          last_offered_starts_at?: string | null
          last_offered_visit_at?: string | null
          offer_expires_at?: string | null
          offered_ends_at?: string | null
          offered_practitioner_id?: string | null
          offered_starts_at?: string | null
          offers_made?: number
          status?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          appointment_id?: string
          closed_reason?: string | null
          created_at?: string
          id?: string
          last_offered_at?: string | null
          last_offered_starts_at?: string | null
          last_offered_visit_at?: string | null
          offer_expires_at?: string | null
          offered_ends_at?: string | null
          offered_practitioner_id?: string | null
          offered_starts_at?: string | null
          offers_made?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "earlier_visit_offers_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "earlier_visit_offers_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: true
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "earlier_visit_offers_offered_practitioner_id_fkey"
            columns: ["offered_practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      gocardless_billing_requests: {
        Row: {
          account_id: string
          authorisation_url: string | null
          created_at: string
          created_by_member: string | null
          expires_at: string | null
          gocardless_billing_request_id: string
          gocardless_flow_id: string | null
          gocardless_mandate_id: string | null
          id: string
          patient_id: string
          status: string
          updated_at: string
        }
        Insert: {
          account_id: string
          authorisation_url?: string | null
          created_at?: string
          created_by_member?: string | null
          expires_at?: string | null
          gocardless_billing_request_id: string
          gocardless_flow_id?: string | null
          gocardless_mandate_id?: string | null
          id?: string
          patient_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          authorisation_url?: string | null
          created_at?: string
          created_by_member?: string | null
          expires_at?: string | null
          gocardless_billing_request_id?: string
          gocardless_flow_id?: string | null
          gocardless_mandate_id?: string | null
          id?: string
          patient_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "gocardless_billing_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gocardless_billing_requests_created_by_member_fkey"
            columns: ["created_by_member"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gocardless_billing_requests_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      gocardless_payment_events: {
        Row: {
          account_id: string
          action: string
          amount_cents: number | null
          charge_date: string | null
          created_at: string
          gocardless_event_id: string
          gocardless_payment_id: string
          id: string
          payment_schedule_id: string | null
        }
        Insert: {
          account_id: string
          action: string
          amount_cents?: number | null
          charge_date?: string | null
          created_at?: string
          gocardless_event_id: string
          gocardless_payment_id: string
          id?: string
          payment_schedule_id?: string | null
        }
        Update: {
          account_id?: string
          action?: string
          amount_cents?: number | null
          charge_date?: string | null
          created_at?: string
          gocardless_event_id?: string
          gocardless_payment_id?: string
          id?: string
          payment_schedule_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gocardless_payment_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gocardless_payment_events_payment_schedule_id_fkey"
            columns: ["payment_schedule_id"]
            isOneToOne: false
            referencedRelation: "payment_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      gocardless_processed_events: {
        Row: {
          account_id: string
          action: string | null
          gocardless_event_id: string
          processed_at: string
          resource_type: string | null
        }
        Insert: {
          account_id: string
          action?: string | null
          gocardless_event_id: string
          processed_at?: string
          resource_type?: string | null
        }
        Update: {
          account_id?: string
          action?: string | null
          gocardless_event_id?: string
          processed_at?: string
          resource_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gocardless_processed_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      habit_checkins: {
        Row: {
          account_id: string
          client_id: string
          created_at: string
          done_at: string
          habit: string
          id: string
          patient_id: string
        }
        Insert: {
          account_id: string
          client_id: string
          created_at?: string
          done_at: string
          habit: string
          id?: string
          patient_id: string
        }
        Update: {
          account_id?: string
          client_id?: string
          created_at?: string
          done_at?: string
          habit?: string
          id?: string
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "habit_checkins_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "habit_checkins_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      note_phrases: {
        Row: {
          account_id: string
          appointment_type_ids: string[]
          body: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          section: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          appointment_type_ids?: string[]
          body: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          section?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          appointment_type_ids?: string[]
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          section?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_phrases_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_phrases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      note_templates: {
        Row: {
          account_id: string
          appointment_type_ids: string[]
          created_at: string
          created_by: string | null
          external_fields: string[] | null
          external_reference: string | null
          fields: Json
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          account_id: string
          appointment_type_ids?: string[]
          created_at?: string
          created_by?: string | null
          external_fields?: string[] | null
          external_reference?: string | null
          fields?: Json
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          appointment_type_ids?: string[]
          created_at?: string
          created_by?: string | null
          external_fields?: string[] | null
          external_reference?: string | null
          fields?: Json
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_templates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_gocardless_mandates: {
        Row: {
          account_id: string
          account_number_ending: string | null
          bank_name: string | null
          gocardless_customer_id: string
          gocardless_mandate_id: string
          id: string
          matched_at: string
          matched_by: string | null
          matched_by_member: string | null
          origin: string
          patient_id: string
          reference: string | null
          scheme: string | null
          status: string
          updated_at: string
        }
        Insert: {
          account_id: string
          account_number_ending?: string | null
          bank_name?: string | null
          gocardless_customer_id: string
          gocardless_mandate_id: string
          id?: string
          matched_at?: string
          matched_by?: string | null
          matched_by_member?: string | null
          origin?: string
          patient_id: string
          reference: string | null
          scheme?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          account_number_ending?: string | null
          bank_name?: string | null
          gocardless_customer_id?: string
          gocardless_mandate_id?: string
          id?: string
          matched_at?: string
          matched_by?: string | null
          matched_by_member?: string | null
          origin?: string
          patient_id?: string
          reference?: string | null
          scheme?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_gocardless_mandates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_gocardless_mandates_matched_by_member_fkey"
            columns: ["matched_by_member"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_gocardless_mandates_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      email_daily_usage: {
        Row: {
          brevo_exhausted_at: string | null
          brevo_sent: number
          bulk_sent: number
          day: string
          resend_exhausted_at: string | null
          resend_observed: number | null
          resend_sent: number
          transactional_sent: number
          updated_at: string
        }
        Insert: {
          brevo_exhausted_at?: string | null
          brevo_sent?: number
          bulk_sent?: number
          day: string
          resend_exhausted_at?: string | null
          resend_observed?: number | null
          resend_sent?: number
          transactional_sent?: number
          updated_at?: string
        }
        Update: {
          brevo_exhausted_at?: string | null
          brevo_sent?: number
          bulk_sent?: number
          day?: string
          resend_exhausted_at?: string | null
          resend_observed?: number | null
          resend_sent?: number
          transactional_sent?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_bulk_usage: {
        Row: {
          account_id: string
          day: string
          deferred: number
          sent: number
        }
        Insert: {
          account_id: string
          day: string
          deferred?: number
          sent?: number
        }
        Update: {
          account_id?: string
          day?: string
          deferred?: number
          sent?: number
        }
        Relationships: [
          {
            foreignKeyName: "email_bulk_usage_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_payment_fees: {
        Row: {
          account_id: string
          in_person_bps: number
          in_person_fixed_cents: number
          updated_at: string
        }
        Insert: {
          account_id: string
          in_person_bps?: number
          in_person_fixed_cents?: number
          updated_at?: string
        }
        Update: {
          account_id?: string
          in_person_bps?: number
          in_person_fixed_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_payment_fees_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_status: {
        Row: {
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      stripe_terminal_locations: {
        Row: {
          account_id: string
          apple_terms_accepted_at: string | null
          clinic_id: string
          created_at: string
          created_by: string | null
          id: string
          livemode: boolean
          location_id: string
          stripe_account: string
        }
        Insert: {
          account_id: string
          apple_terms_accepted_at?: string | null
          clinic_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          livemode: boolean
          location_id: string
          stripe_account: string
        }
        Update: {
          account_id?: string
          apple_terms_accepted_at?: string | null
          clinic_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          livemode?: boolean
          location_id?: string
          stripe_account?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_terminal_locations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_terminal_locations_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: true
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_terminal_locations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      third_parties: {
        Row: {
          account_id: string
          active: boolean
          address: string | null
          contact_name: string | null
          created_at: string
          email: string | null
          id: string
          kind: string
          name: string
          notes: string | null
          phone: string | null
          tax_id: string | null
        }
        Insert: {
          account_id: string
          active?: boolean
          address?: string | null
          contact_name?: string | null
          created_at?: string
          email?: string | null
          id?: string
          kind?: string
          name: string
          notes?: string | null
          phone?: string | null
          tax_id?: string | null
        }
        Update: {
          account_id?: string
          active?: boolean
          address?: string | null
          contact_name?: string | null
          created_at?: string
          email?: string | null
          id?: string
          kind?: string
          name?: string
          notes?: string | null
          phone?: string | null
          tax_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "third_parties_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      third_party_rates: {
        Row: {
          account_id: string
          appointment_type_id: string
          copay_cents: number
          created_at: string
          id: string
          pays_cents: number
          third_party_id: string
        }
        Insert: {
          account_id: string
          appointment_type_id: string
          copay_cents?: number
          created_at?: string
          id?: string
          pays_cents: number
          third_party_id: string
        }
        Update: {
          account_id?: string
          appointment_type_id?: string
          copay_cents?: number
          created_at?: string
          id?: string
          pays_cents?: number
          third_party_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "third_party_rates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_rates_appointment_type_id_fkey"
            columns: ["appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_rates_third_party_id_fkey"
            columns: ["third_party_id"]
            isOneToOne: false
            referencedRelation: "third_parties"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_third_parties: {
        Row: {
          account_id: string
          active: boolean
          authorization_number: string | null
          authorized_sessions: number | null
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          patient_id: string
          policy_number: string | null
          third_party_id: string
          valid_until: string | null
        }
        Insert: {
          account_id: string
          active?: boolean
          authorization_number?: string | null
          authorized_sessions?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          patient_id: string
          policy_number?: string | null
          third_party_id: string
          valid_until?: string | null
        }
        Update: {
          account_id?: string
          active?: boolean
          authorization_number?: string | null
          authorized_sessions?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          patient_id?: string
          policy_number?: string | null
          third_party_id?: string
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_third_parties_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_third_parties_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_third_parties_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_third_parties_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_third_parties_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_third_parties_third_party_id_fkey"
            columns: ["third_party_id"]
            isOneToOne: false
            referencedRelation: "third_parties"
            referencedColumns: ["id"]
          },
        ]
      }
      third_party_charges: {
        Row: {
          account_id: string
          amount_cents: number
          appointment_id: string | null
          authorization_number: string | null
          created_at: string
          created_by: string | null
          description: string
          id: string
          invoice_id: string | null
          invoice_line_item_id: string | null
          line_description: string | null
          list_price_cents: number | null
          patient_id: string
          patient_third_party_id: string | null
          policy_number: string | null
          service_date: string
          status: string
          third_party_id: string
          voided_at: string | null
        }
        Insert: {
          account_id: string
          amount_cents: number
          appointment_id?: string | null
          authorization_number?: string | null
          created_at?: string
          created_by?: string | null
          description: string
          id?: string
          invoice_id?: string | null
          invoice_line_item_id?: string | null
          line_description?: string | null
          list_price_cents?: number | null
          patient_id: string
          patient_third_party_id?: string | null
          policy_number?: string | null
          service_date: string
          status?: string
          third_party_id: string
          voided_at?: string | null
        }
        Update: {
          account_id?: string
          amount_cents?: number
          appointment_id?: string | null
          authorization_number?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          id?: string
          invoice_id?: string | null
          invoice_line_item_id?: string | null
          line_description?: string | null
          list_price_cents?: number | null
          patient_id?: string
          patient_third_party_id?: string | null
          policy_number?: string | null
          service_date?: string
          status?: string
          third_party_id?: string
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "third_party_charges_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_invoice_line_item_id_fkey"
            columns: ["invoice_line_item_id"]
            isOneToOne: false
            referencedRelation: "invoice_line_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "third_party_charges_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "third_party_charges_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_patient_third_party_id_fkey"
            columns: ["patient_third_party_id"]
            isOneToOne: false
            referencedRelation: "patient_third_parties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_charges_third_party_id_fkey"
            columns: ["third_party_id"]
            isOneToOne: false
            referencedRelation: "third_parties"
            referencedColumns: ["id"]
          },
        ]
      }
      third_party_payments: {
        Row: {
          account_id: string
          amount_cents: number
          created_at: string
          created_by: string | null
          id: string
          method: string
          notes: string | null
          received_on: string
          reference: string | null
          third_party_id: string
        }
        Insert: {
          account_id: string
          amount_cents: number
          created_at?: string
          created_by?: string | null
          id?: string
          method?: string
          notes?: string | null
          received_on?: string
          reference?: string | null
          third_party_id: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          created_at?: string
          created_by?: string | null
          id?: string
          method?: string
          notes?: string | null
          received_on?: string
          reference?: string | null
          third_party_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "third_party_payments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_payments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_payments_third_party_id_fkey"
            columns: ["third_party_id"]
            isOneToOne: false
            referencedRelation: "third_parties"
            referencedColumns: ["id"]
          },
        ]
      }
      third_party_payment_allocations: {
        Row: {
          account_id: string
          amount_cents: number
          charge_id: string
          created_at: string
          id: string
          payment_id: string
        }
        Insert: {
          account_id: string
          amount_cents: number
          charge_id: string
          created_at?: string
          id?: string
          payment_id: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          charge_id?: string
          created_at?: string
          id?: string
          payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "third_party_payment_allocations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_payment_allocations_charge_id_fkey"
            columns: ["charge_id"]
            isOneToOne: false
            referencedRelation: "third_party_charges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "third_party_payment_allocations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "third_party_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      monthly_goals: {
        Row: {
          account_id: string
          metric: string
          month: string
          target: number
          updated_at: string
        }
        Insert: {
          account_id: string
          metric: string
          month: string
          target: number
          updated_at?: string
        }
        Update: {
          account_id?: string
          metric?: string
          month?: string
          target?: number
          updated_at?: string
        }
        Relationships: []
      }
      gift_voucher_settings: {
        Row: {
          account_id: string
          allow_custom_amount: boolean
          amounts_cents: number[]
          appointment_type_ids: string[]
          enabled: boolean
          package_ids: string[]
          updated_at: string
          valid_months: number
        }
        Insert: {
          account_id: string
          allow_custom_amount?: boolean
          amounts_cents?: number[]
          appointment_type_ids?: string[]
          enabled?: boolean
          package_ids?: string[]
          updated_at?: string
          valid_months?: number
        }
        Update: {
          account_id?: string
          allow_custom_amount?: boolean
          amounts_cents?: number[]
          appointment_type_ids?: string[]
          enabled?: boolean
          package_ids?: string[]
          updated_at?: string
          valid_months?: number
        }
        Relationships: []
      }
      gift_vouchers: {
        Row: {
          account_id: string
          appointment_type_id: string | null
          buyer_email: string
          code: string
          created_at: string
          deliver_to: string
          expires_at: string | null
          from_name: string
          id: string
          item_name: string
          kind: string
          message: string | null
          package_id: string | null
          paid_at: string | null
          recipient_email: string | null
          redeemed_at: string | null
          redeemed_by: string | null
          redeemed_payment_id: string | null
          send_on: string | null
          sent_at: string | null
          status: string
          stripe_payment_intent_id: string | null
          to_name: string
          value_cents: number
        }
        Insert: {
          account_id: string
          appointment_type_id?: string | null
          buyer_email: string
          code: string
          created_at?: string
          deliver_to: string
          expires_at?: string | null
          from_name: string
          id?: string
          item_name: string
          kind: string
          message?: string | null
          package_id?: string | null
          paid_at?: string | null
          recipient_email?: string | null
          redeemed_at?: string | null
          redeemed_by?: string | null
          redeemed_payment_id?: string | null
          send_on?: string | null
          sent_at?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          to_name: string
          value_cents: number
        }
        Update: {
          account_id?: string
          appointment_type_id?: string | null
          buyer_email?: string
          code?: string
          created_at?: string
          deliver_to?: string
          expires_at?: string | null
          from_name?: string
          id?: string
          item_name?: string
          kind?: string
          message?: string | null
          package_id?: string | null
          paid_at?: string | null
          recipient_email?: string | null
          redeemed_at?: string | null
          redeemed_by?: string | null
          redeemed_payment_id?: string | null
          send_on?: string | null
          sent_at?: string | null
          status?: string
          stripe_payment_intent_id?: string | null
          to_name?: string
          value_cents?: number
        }
        Relationships: []
      }
      patient_push_log: {
        Row: {
          account_id: string
          body: string
          created_at: string
          delivered_count: number | null
          id: string
          kind: string | null
          patient_id: string
          title: string
        }
        Insert: {
          account_id: string
          body: string
          created_at?: string
          delivered_count?: number | null
          id?: string
          kind?: string | null
          patient_id: string
          title: string
        }
        Update: {
          account_id?: string
          body?: string
          created_at?: string
          delivered_count?: number | null
          id?: string
          kind?: string | null
          patient_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_push_log_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_push_log_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      exercise_program_items: {
        Row: {
          account_id: string
          created_at: string
          exercise_id: string
          frequency: string | null
          id: string
          notes: string | null
          position: number
          program_id: string
          progressive: boolean
          reps: string | null
          sets: number | null
        }
        Insert: {
          account_id: string
          created_at?: string
          exercise_id: string
          frequency?: string | null
          id?: string
          notes?: string | null
          position?: number
          program_id: string
          progressive?: boolean
          reps?: string | null
          sets?: number | null
        }
        Update: {
          account_id?: string
          created_at?: string
          exercise_id?: string
          frequency?: string | null
          id?: string
          notes?: string | null
          position?: number
          program_id?: string
          progressive?: boolean
          reps?: string | null
          sets?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "exercise_program_items_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exercise_program_items_exercise_id_fkey"
            columns: ["exercise_id"]
            isOneToOne: false
            referencedRelation: "exercises"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exercise_program_items_program_id_fkey"
            columns: ["program_id"]
            isOneToOne: false
            referencedRelation: "exercise_programs"
            referencedColumns: ["id"]
          },
        ]
      }
      exercise_programs: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "exercise_programs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exercise_programs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      exercise_schedules: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          steps: Json
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          steps?: Json
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          steps?: Json
        }
        Relationships: [
          {
            foreignKeyName: "exercise_schedules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exercise_schedules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      exercises: {
        Row: {
          account_id: string
          archived_at: string | null
          starter_key: string | null
          created_at: string
          created_by: string | null
          external_reference: string | null
          id: string
          instructions: string | null
          media_path: string | null
          media_url: string | null
          name: string
          equipment: string | null
          language: string | null
          level: string | null
          region: string | null
          translations: Json
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          starter_key?: string | null
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          instructions?: string | null
          media_path?: string | null
          media_url?: string | null
          name: string
          equipment?: string | null
          language?: string | null
          level?: string | null
          region?: string | null
          translations?: Json
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          starter_key?: string | null
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          instructions?: string | null
          media_path?: string | null
          media_url?: string | null
          name?: string
          equipment?: string | null
          language?: string | null
          level?: string | null
          region?: string | null
          translations?: Json
        }
        Relationships: [
          {
            foreignKeyName: "exercises_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exercises_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      inbox_assignments: {
        Row: {
          account_id: string
          assigned_at: string
          assigned_by: string | null
          conversation_key: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          assigned_at?: string
          assigned_by?: string | null
          conversation_key: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          assigned_at?: string
          assigned_by?: string | null
          conversation_key?: string
          team_member_id?: string
        }
        Relationships: []
      }
      inbox_snoozes: {
        Row: {
          account_id: string
          conversation_key: string
          created_at: string
          snoozed_until: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          conversation_key: string
          created_at?: string
          snoozed_until: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          conversation_key?: string
          created_at?: string
          snoozed_until?: string
          team_member_id?: string
        }
        Relationships: []
      }
      inbox_reads: {
        Row: {
          account_id: string
          conversation_key: string
          last_read_at: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          conversation_key: string
          last_read_at?: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          conversation_key?: string
          last_read_at?: string
          team_member_id?: string
        }
        Relationships: []
      }
      inbox_notes: {
        Row: {
          account_id: string
          author_id: string | null
          body: string
          conversation_key: string
          created_at: string
          id: string
          mentions: string[]
        }
        Insert: {
          account_id: string
          author_id?: string | null
          body: string
          conversation_key: string
          created_at?: string
          id?: string
          mentions?: string[]
        }
        Update: {
          account_id?: string
          author_id?: string | null
          body?: string
          conversation_key?: string
          created_at?: string
          id?: string
          mentions?: string[]
        }
        Relationships: []
      }
      inbox_reply_drafts: {
        Row: {
          account_id: string
          body: string
          conversation_key: string
          created_at: string
          dismissed_at: string | null
          drafted_through_at: string
          handed_over_at: string | null
          handover_lifts_on_reply: boolean
        }
        Insert: {
          account_id: string
          body: string
          conversation_key: string
          created_at?: string
          dismissed_at?: string | null
          drafted_through_at: string
          handed_over_at?: string | null
          handover_lifts_on_reply?: boolean
        }
        Update: {
          account_id?: string
          body?: string
          conversation_key?: string
          created_at?: string
          dismissed_at?: string | null
          drafted_through_at?: string
          handed_over_at?: string | null
          handover_lifts_on_reply?: boolean
        }
        Relationships: []
      }
      account_credits: {
        Row: {
          account_id: string
          amount_cents: number
          created_at: string
          created_by: string | null
          external_reference: string | null
          id: string
          invoice_id: string | null
          is_spend: boolean
          method: string | null
          patient_id: string
          payment_id: string | null
          reason: string | null
        }
        Insert: {
          account_id: string
          amount_cents: number
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          invoice_id?: string | null
          is_spend?: boolean
          method?: string | null
          patient_id: string
          payment_id?: string | null
          reason?: string | null
        }
        Update: {
          account_id?: string
          amount_cents?: number
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          invoice_id?: string | null
          is_spend?: boolean
          method?: string | null
          patient_id?: string
          payment_id?: string | null
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "account_credits_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_credits_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_credits_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_credits_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_credits_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "account_credits_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "account_credits_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_credits_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      account_invites: {
        Row: {
          accepted_at: string | null
          accepted_team_member_id: string | null
          account_id: string
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          link_practitioner_name: string | null
          role: string
          role_id: string | null
          token: string
          clinic_ids: string[] | null
          is_practitioner: boolean | null
          last_sent_at: string | null
        }
        Insert: {
          accepted_at?: string | null
          accepted_team_member_id?: string | null
          account_id: string
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          link_practitioner_name?: string | null
          role?: string
          role_id?: string | null
          token?: string
          clinic_ids?: string[] | null
          is_practitioner?: boolean | null
          last_sent_at?: string | null
        }
        Update: {
          accepted_at?: string | null
          accepted_team_member_id?: string | null
          account_id?: string
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          link_practitioner_name?: string | null
          role?: string
          role_id?: string | null
          token?: string
          clinic_ids?: string[] | null
          is_practitioner?: boolean | null
          last_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "account_invites_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_invites_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "account_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      account_secrets: {
        Row: {
          account_id: string
          created_at: string
          name: string
          updated_at: string
          value: string
        }
        Insert: {
          account_id: string
          created_at?: string
          name: string
          updated_at?: string
          value: string
        }
        Update: {
          account_id?: string
          created_at?: string
          name?: string
          updated_at?: string
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_secrets_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      account_roles: {
        Row: {
          account_id: string
          created_at: string
          description: string | null
          id: string
          is_system: boolean
          name: string
          permissions: Json
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          description?: string | null
          id?: string
          is_system?: boolean
          name: string
          permissions?: Json
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          description?: string | null
          id?: string
          is_system?: boolean
          name?: string
          permissions?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_roles_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          appointment_confirmation_channels: string[]
          appointment_confirmation_enabled: boolean
          appointment_reminder_channels: string[]
          appointment_reminder_enabled: boolean
          appointment_reminder_days_before: number
          appointment_reminder_hours_before: number
          bono_sort: string
          calendar_flow_steps: string[]
          cancellation_fee_cents: number | null
          cash_close_count_cash: boolean
          cash_close_requires_processed: boolean
          clinical_retention_years: number
          clinic_types: string[] | null
          created_at: string
          default_phone_country: string
          earlier_first_visit_offers: boolean
          email_branding: Json | null
          email_confirmation_body: string | null
          email_confirmation_subject: string | null
          email_reminder_body: string | null
          email_reminder_subject: string | null
          factura_prefix: string
          factura_tax_exemption_code: string | null
          factura_tax_rate_bp: number
          factura_tax_type: string | null
          gocardless_connected_at: string | null
          gocardless_environment: string | null
          gocardless_organisation_id: string | null
          gocardless_verification_status: string | null
          google_ads_account_name: string | null
          google_ads_currency: string | null
          google_ads_customer_id: string | null
          google_ads_login_customer_id: string | null
          google_business_account: string | null
          google_business_location: string | null
          google_business_location_title: string | null
          google_rating: number | null
          google_review_count: number | null
          google_review_url: string | null
          hidden_modules: string[]
          google_reviews_synced_at: string | null
          hide_account_balance: boolean
          hide_invoice_balance: boolean
          hide_logo_on_invoices: boolean
          hide_next_visit_on_invoices: boolean
          hide_payments_on_invoices: boolean
          hide_provider_on_invoices: boolean
          id: string
          instagram_access_token: string | null
          instagram_user_id: string | null
          invoice_email_body: string | null
          invoice_email_subject: string | null
          lead_convert_after_visits: number | null
          lead_convert_appointment_type_id: string | null
          lead_default_value_cents: number | null
          leave_carry_over_days: number
          maintenance_discharge_recall_months: number
          maintenance_frequency_unit: string
          maintenance_frequency_value: number
          maintenance_habits_article_ids: string[]
          maintenance_habits_on_discharge: boolean
          maintenance_habits_on_start: boolean
          maintenance_membership_id: string | null
          maintenance_total_visits: number | null
          maintenance_visits_per_period: number
          messenger_page_id: string | null
          meta_ads_access_token: string | null
          meta_ads_account_id: string | null
          missed_appointment_fee_cents: number | null
          name: string
          new_lead_notify_email: string | null
          new_lead_notify_whatsapp: string | null
          new_lead_notify_whatsapp_template_language: string | null
          new_lead_notify_whatsapp_template_name: string | null
          new_patient_field_config: Json
          next_invoice_number: number | null
          online_booking_background_color: string | null
          online_booking_card_on_file: boolean
          online_booking_gtm_id: string | null
          online_booking_hide_heading: boolean
          online_booking_hide_language_picker: boolean
          online_booking_hide_logo: boolean
          online_booking_max_days_ahead: number
          online_booking_min_notice_hours: number
          online_booking_notify_email: string | null
          online_booking_notify_whatsapp: string | null
          online_booking_notify_whatsapp_template_language: string
          online_booking_notify_whatsapp_template_name: string | null
          online_booking_practitioner_order: string
          online_booking_primary_color: string | null
          online_booking_referral_url: string | null
          online_booking_secondary_color: string | null
          online_booking_success_url: string | null
          online_booking_text_overrides: Json
          owner_phone: string | null
          patient_app_booking_enabled: boolean
          patient_app_brand_color: string | null
          patient_app_brand_logo_path: string | null
          patient_app_brand_name: string | null
          patient_app_cancel_counts_as_change: boolean
          patient_app_cancel_enabled: boolean
          patient_app_change_notice_hours: number
          patient_app_features: Json
          patient_app_max_changes: number | null
          patient_app_review_after_visit: number
          patient_app_review_enabled: boolean
          patient_app_review_min_stars: number
          patient_app_white_label_requested_at: string | null
          patient_app_white_label_requested_by: string | null
          patient_app_reschedule_enabled: boolean
          practicehub_api_key: string | null
          practicehub_base_url: string | null
          practicehub_contact_email: string | null
          recall_assignee_default: string
          recall_assignee_member_id: string | null
          rectificativa_prefix: string
          referral_program_enabled: boolean
          referral_reward_text: string | null
          region: string
          referred_by_account_id: string | null
          product: string
          require_two_factor: boolean
          scheduling_policy_fee_cents: number | null
          send_invoices_automatically_default: boolean
          show_dob_on_invoices: boolean
          show_ssn_on_invoices: boolean
          show_taxes_on_invoices: boolean
          signup_attribution: Json | null
          slug: string
          stripe_app_payments_enabled: boolean
          stripe_connect_account_id: string | null
          stripe_publishable_key: string | null
          stripe_secret_key: string | null
          stripe_webhook_secret: string | null
          superbill_diagnoses_adult: string[]
          superbill_diagnoses_child: string[]
          superbill_email_after_visit: boolean
          superbill_group_npi: string | null
          superbill_place_of_service: string
          verifactu_mode: string
          verifactu_production_from: string | null
          verifactu_sender: string
          waitlist_auto_offer: boolean
          waitlist_offer_mode: string
          webchat_enabled: boolean
          webchat_greeting: string | null
          whatsapp_access_token: string | null
          whatsapp_business_account_id: string | null
          whatsapp_business_app_since: string | null
          whatsapp_calendar_enabled: boolean
          whatsapp_calendar_flow_id: string | null
          whatsapp_calendar_flow_version: number | null
          whatsapp_calendar_in_offers: boolean
          whatsapp_calendar_in_recall: boolean
          whatsapp_calendar_in_reminder: boolean
          whatsapp_calendar_notice_minutes: number
          whatsapp_calendar_phone_number_id: string | null
          whatsapp_calendar_type_ids: string[] | null
          whatsapp_calendar_window_days: number
          whatsapp_confirmation_template_language: string
          whatsapp_confirmation_template_name: string | null
          whatsapp_phone_number_id: string | null
          whatsapp_invoice_template_language: string
          whatsapp_invoice_template_name: string | null
          whatsapp_recall_template_language: string
          whatsapp_recall_template_name: string | null
          whatsapp_reminder_template_language: string | null
          whatsapp_reminder_template_name: string | null
          collaborator_irpf_pct: number
          collaborator_receipts_required: boolean
          collaborators_enabled: boolean
          collaborators_see_summary: boolean
          tax_provision_pct: number
        }
        Insert: {
          appointment_confirmation_channels?: string[]
          appointment_confirmation_enabled?: boolean
          appointment_reminder_channels?: string[]
          appointment_reminder_enabled?: boolean
          appointment_reminder_days_before?: number
          appointment_reminder_hours_before?: number
          bono_sort?: string
          calendar_flow_steps?: string[]
          cancellation_fee_cents?: number | null
          cash_close_count_cash?: boolean
          cash_close_requires_processed?: boolean
          clinical_retention_years?: number
          clinic_types?: string[] | null
          created_at?: string
          earlier_first_visit_offers?: boolean
          email_branding?: Json | null
          email_confirmation_body?: string | null
          email_confirmation_subject?: string | null
          email_reminder_body?: string | null
          email_reminder_subject?: string | null
          factura_prefix?: string
          factura_tax_exemption_code?: string | null
          factura_tax_rate_bp?: number
          factura_tax_type?: string | null
          gocardless_connected_at?: string | null
          gocardless_environment?: string | null
          gocardless_organisation_id?: string | null
          gocardless_verification_status?: string | null
          google_ads_account_name?: string | null
          google_ads_currency?: string | null
          google_ads_customer_id?: string | null
          google_ads_login_customer_id?: string | null
          google_business_account?: string | null
          google_business_location?: string | null
          google_business_location_title?: string | null
          google_rating?: number | null
          google_review_count?: number | null
          google_review_url?: string | null
          hidden_modules?: string[]
          google_reviews_synced_at?: string | null
          hide_account_balance?: boolean
          hide_invoice_balance?: boolean
          hide_logo_on_invoices?: boolean
          hide_next_visit_on_invoices?: boolean
          hide_payments_on_invoices?: boolean
          hide_provider_on_invoices?: boolean
          id?: string
          instagram_access_token?: string | null
          instagram_user_id?: string | null
          invoice_email_body?: string | null
          invoice_email_subject?: string | null
          lead_convert_after_visits?: number | null
          lead_convert_appointment_type_id?: string | null
          lead_default_value_cents?: number | null
          leave_carry_over_days?: number
          maintenance_discharge_recall_months?: number
          maintenance_frequency_unit?: string
          maintenance_frequency_value?: number
          maintenance_habits_article_ids?: string[]
          maintenance_habits_on_discharge?: boolean
          maintenance_habits_on_start?: boolean
          maintenance_membership_id?: string | null
          maintenance_total_visits?: number | null
          maintenance_visits_per_period?: number
          messenger_page_id?: string | null
          meta_ads_access_token?: string | null
          meta_ads_account_id?: string | null
          missed_appointment_fee_cents?: number | null
          name: string
          new_lead_notify_email?: string | null
          new_lead_notify_whatsapp?: string | null
          new_lead_notify_whatsapp_template_language?: string | null
          new_lead_notify_whatsapp_template_name?: string | null
          new_patient_field_config?: Json
          next_invoice_number?: number | null
          online_booking_background_color?: string | null
          online_booking_card_on_file?: boolean
          online_booking_gtm_id?: string | null
          online_booking_hide_heading?: boolean
          online_booking_hide_language_picker?: boolean
          online_booking_hide_logo?: boolean
          online_booking_max_days_ahead?: number
          online_booking_min_notice_hours?: number
          online_booking_notify_email?: string | null
          online_booking_notify_whatsapp?: string | null
          online_booking_notify_whatsapp_template_language?: string
          online_booking_notify_whatsapp_template_name?: string | null
          online_booking_practitioner_order?: string
          online_booking_primary_color?: string | null
          online_booking_referral_url?: string | null
          online_booking_secondary_color?: string | null
          online_booking_success_url?: string | null
          online_booking_text_overrides?: Json
          owner_phone?: string | null
          patient_app_booking_enabled?: boolean
          patient_app_brand_color?: string | null
          patient_app_brand_logo_path?: string | null
          patient_app_brand_name?: string | null
          patient_app_cancel_counts_as_change?: boolean
          patient_app_cancel_enabled?: boolean
          patient_app_change_notice_hours?: number
          patient_app_features?: Json
          patient_app_max_changes?: number | null
          patient_app_review_after_visit?: number
          patient_app_review_enabled?: boolean
          patient_app_review_min_stars?: number
          patient_app_white_label_requested_at?: string | null
          patient_app_white_label_requested_by?: string | null
          patient_app_reschedule_enabled?: boolean
          practicehub_api_key?: string | null
          practicehub_base_url?: string | null
          practicehub_contact_email?: string | null
          recall_assignee_default?: string
          recall_assignee_member_id?: string | null
          rectificativa_prefix?: string
          referral_program_enabled?: boolean
          referral_reward_text?: string | null
          region?: string
          referred_by_account_id?: string | null
          product?: string
          require_two_factor?: boolean
          scheduling_policy_fee_cents?: number | null
          send_invoices_automatically_default?: boolean
          show_dob_on_invoices?: boolean
          show_ssn_on_invoices?: boolean
          show_taxes_on_invoices?: boolean
          signup_attribution?: Json | null
          slug: string
          stripe_app_payments_enabled?: boolean
          stripe_connect_account_id?: string | null
          stripe_publishable_key?: string | null
          stripe_secret_key?: string | null
          stripe_webhook_secret?: string | null
          superbill_diagnoses_adult?: string[]
          superbill_diagnoses_child?: string[]
          superbill_email_after_visit?: boolean
          superbill_group_npi?: string | null
          superbill_place_of_service?: string
          verifactu_mode?: string
          verifactu_production_from?: string | null
          verifactu_sender?: string
          waitlist_auto_offer?: boolean
          waitlist_offer_mode?: string
          webchat_enabled?: boolean
          webchat_greeting?: string | null
          whatsapp_access_token?: string | null
          whatsapp_business_account_id?: string | null
          whatsapp_business_app_since?: string | null
          whatsapp_calendar_enabled?: boolean
          whatsapp_calendar_flow_id?: string | null
          whatsapp_calendar_flow_version?: number | null
          whatsapp_calendar_in_offers?: boolean
          whatsapp_calendar_in_recall?: boolean
          whatsapp_calendar_in_reminder?: boolean
          whatsapp_calendar_notice_minutes?: number
          whatsapp_calendar_phone_number_id?: string | null
          whatsapp_calendar_type_ids?: string[] | null
          whatsapp_calendar_window_days?: number
          whatsapp_confirmation_template_language?: string
          whatsapp_confirmation_template_name?: string | null
          whatsapp_phone_number_id?: string | null
          whatsapp_invoice_template_language?: string
          whatsapp_invoice_template_name?: string | null
          whatsapp_recall_template_language?: string
          whatsapp_recall_template_name?: string | null
          whatsapp_reminder_template_language?: string | null
          whatsapp_reminder_template_name?: string | null
          collaborator_irpf_pct?: number
          collaborator_receipts_required?: boolean
          collaborators_enabled?: boolean
          collaborators_see_summary?: boolean
          tax_provision_pct?: number
        }
        Update: {
          appointment_confirmation_channels?: string[]
          appointment_confirmation_enabled?: boolean
          appointment_reminder_channels?: string[]
          appointment_reminder_enabled?: boolean
          appointment_reminder_days_before?: number
          appointment_reminder_hours_before?: number
          bono_sort?: string
          calendar_flow_steps?: string[]
          cancellation_fee_cents?: number | null
          cash_close_count_cash?: boolean
          cash_close_requires_processed?: boolean
          clinical_retention_years?: number
          clinic_types?: string[] | null
          created_at?: string
          default_phone_country?: string
          earlier_first_visit_offers?: boolean
          email_branding?: Json | null
          email_confirmation_body?: string | null
          email_confirmation_subject?: string | null
          email_reminder_body?: string | null
          email_reminder_subject?: string | null
          factura_prefix?: string
          factura_tax_exemption_code?: string | null
          factura_tax_rate_bp?: number
          factura_tax_type?: string | null
          gocardless_connected_at?: string | null
          gocardless_environment?: string | null
          gocardless_organisation_id?: string | null
          gocardless_verification_status?: string | null
          google_ads_account_name?: string | null
          google_ads_currency?: string | null
          google_ads_customer_id?: string | null
          google_ads_login_customer_id?: string | null
          google_business_account?: string | null
          google_business_location?: string | null
          google_business_location_title?: string | null
          google_rating?: number | null
          google_review_count?: number | null
          google_review_url?: string | null
          hidden_modules?: string[]
          google_reviews_synced_at?: string | null
          hide_account_balance?: boolean
          hide_invoice_balance?: boolean
          hide_logo_on_invoices?: boolean
          hide_next_visit_on_invoices?: boolean
          hide_payments_on_invoices?: boolean
          hide_provider_on_invoices?: boolean
          id?: string
          instagram_access_token?: string | null
          instagram_user_id?: string | null
          invoice_email_body?: string | null
          invoice_email_subject?: string | null
          lead_convert_after_visits?: number | null
          lead_convert_appointment_type_id?: string | null
          lead_default_value_cents?: number | null
          leave_carry_over_days?: number
          maintenance_discharge_recall_months?: number
          maintenance_frequency_unit?: string
          maintenance_frequency_value?: number
          maintenance_habits_article_ids?: string[]
          maintenance_habits_on_discharge?: boolean
          maintenance_habits_on_start?: boolean
          maintenance_membership_id?: string | null
          maintenance_total_visits?: number | null
          maintenance_visits_per_period?: number
          messenger_page_id?: string | null
          meta_ads_access_token?: string | null
          meta_ads_account_id?: string | null
          missed_appointment_fee_cents?: number | null
          name?: string
          new_lead_notify_email?: string | null
          new_lead_notify_whatsapp?: string | null
          new_lead_notify_whatsapp_template_language?: string | null
          new_lead_notify_whatsapp_template_name?: string | null
          new_patient_field_config?: Json
          next_invoice_number?: number | null
          online_booking_background_color?: string | null
          online_booking_card_on_file?: boolean
          online_booking_gtm_id?: string | null
          online_booking_hide_heading?: boolean
          online_booking_hide_language_picker?: boolean
          online_booking_hide_logo?: boolean
          online_booking_max_days_ahead?: number
          online_booking_min_notice_hours?: number
          online_booking_notify_email?: string | null
          online_booking_notify_whatsapp?: string | null
          online_booking_notify_whatsapp_template_language?: string
          online_booking_notify_whatsapp_template_name?: string | null
          online_booking_practitioner_order?: string
          online_booking_primary_color?: string | null
          online_booking_referral_url?: string | null
          online_booking_secondary_color?: string | null
          online_booking_success_url?: string | null
          online_booking_text_overrides?: Json
          owner_phone?: string | null
          patient_app_booking_enabled?: boolean
          patient_app_brand_color?: string | null
          patient_app_brand_logo_path?: string | null
          patient_app_brand_name?: string | null
          patient_app_cancel_counts_as_change?: boolean
          patient_app_cancel_enabled?: boolean
          patient_app_change_notice_hours?: number
          patient_app_features?: Json
          patient_app_max_changes?: number | null
          patient_app_review_after_visit?: number
          patient_app_review_enabled?: boolean
          patient_app_review_min_stars?: number
          patient_app_white_label_requested_at?: string | null
          patient_app_white_label_requested_by?: string | null
          patient_app_reschedule_enabled?: boolean
          practicehub_api_key?: string | null
          practicehub_base_url?: string | null
          practicehub_contact_email?: string | null
          recall_assignee_default?: string
          recall_assignee_member_id?: string | null
          rectificativa_prefix?: string
          referral_program_enabled?: boolean
          referral_reward_text?: string | null
          region?: string
          referred_by_account_id?: string | null
          product?: string
          require_two_factor?: boolean
          scheduling_policy_fee_cents?: number | null
          send_invoices_automatically_default?: boolean
          show_dob_on_invoices?: boolean
          show_ssn_on_invoices?: boolean
          show_taxes_on_invoices?: boolean
          signup_attribution?: Json | null
          slug?: string
          stripe_app_payments_enabled?: boolean
          stripe_connect_account_id?: string | null
          stripe_publishable_key?: string | null
          stripe_secret_key?: string | null
          stripe_webhook_secret?: string | null
          superbill_diagnoses_adult?: string[]
          superbill_diagnoses_child?: string[]
          superbill_email_after_visit?: boolean
          superbill_group_npi?: string | null
          superbill_place_of_service?: string
          verifactu_mode?: string
          verifactu_production_from?: string | null
          verifactu_sender?: string
          waitlist_auto_offer?: boolean
          waitlist_offer_mode?: string
          webchat_enabled?: boolean
          webchat_greeting?: string | null
          whatsapp_access_token?: string | null
          whatsapp_business_account_id?: string | null
          whatsapp_business_app_since?: string | null
          whatsapp_calendar_enabled?: boolean
          whatsapp_calendar_flow_id?: string | null
          whatsapp_calendar_flow_version?: number | null
          whatsapp_calendar_in_offers?: boolean
          whatsapp_calendar_in_recall?: boolean
          whatsapp_calendar_in_reminder?: boolean
          whatsapp_calendar_notice_minutes?: number
          whatsapp_calendar_phone_number_id?: string | null
          whatsapp_calendar_type_ids?: string[] | null
          whatsapp_calendar_window_days?: number
          whatsapp_confirmation_template_language?: string
          whatsapp_confirmation_template_name?: string | null
          whatsapp_phone_number_id?: string | null
          whatsapp_invoice_template_language?: string
          whatsapp_invoice_template_name?: string | null
          whatsapp_recall_template_language?: string
          whatsapp_recall_template_name?: string | null
          whatsapp_reminder_template_language?: string | null
          whatsapp_reminder_template_name?: string | null
          collaborator_irpf_pct?: number
          collaborator_receipts_required?: boolean
          collaborators_enabled?: boolean
          collaborators_see_summary?: boolean
          tax_provision_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "accounts_referred_by_account_id_fkey"
            columns: ["referred_by_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      api_rate_limits: {
        Row: {
          request_count: number
          token_id: string
          window_started_at: string
        }
        Insert: {
          request_count?: number
          token_id: string
          window_started_at?: string
        }
        Update: {
          request_count?: number
          token_id?: string
          window_started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_rate_limits_token_id_fkey"
            columns: ["token_id"]
            isOneToOne: true
            referencedRelation: "api_tokens"
            referencedColumns: ["id"]
          },
        ]
      }
      api_request_logs: {
        Row: {
          account_id: string
          created_at: string
          duration_ms: number | null
          error_message: string | null
          id: string
          method: string
          path: string
          request_id: string
          status_code: number
          token_id: string | null
        }
        Insert: {
          account_id: string
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          id?: string
          method: string
          path: string
          request_id: string
          status_code: number
          token_id?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          id?: string
          method?: string
          path?: string
          request_id?: string
          status_code?: number
          token_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "api_request_logs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "api_request_logs_token_id_fkey"
            columns: ["token_id"]
            isOneToOne: false
            referencedRelation: "api_tokens"
            referencedColumns: ["id"]
          },
        ]
      }
      api_tokens: {
        Row: {
          account_id: string
          app_contact: string | null
          app_name: string | null
          created_at: string
          created_by: string | null
          expires_at: string | null
          id: string
          last_used_at: string | null
          name: string
          revoked_at: string | null
          scopes: string[]
          token_hash: string
          token_prefix: string
        }
        Insert: {
          account_id: string
          app_contact?: string | null
          app_name?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          last_used_at?: string | null
          name: string
          revoked_at?: string | null
          scopes?: string[]
          token_hash: string
          token_prefix: string
        }
        Update: {
          account_id?: string
          app_contact?: string | null
          app_name?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          scopes?: string[]
          token_hash?: string
          token_prefix?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_tokens_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "api_tokens_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      app_opens: {
        Row: {
          account_id: string
          device_id: string
          first_seen_at: string
          last_seen_at: string
          platform: string
          user_id: string | null
        }
        Insert: {
          account_id: string
          device_id: string
          first_seen_at?: string
          last_seen_at?: string
          platform: string
          user_id?: string | null
        }
        Update: {
          account_id?: string
          device_id?: string
          first_seen_at?: string
          last_seen_at?: string
          platform?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_opens_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_reschedules: {
        Row: {
          account_id: string
          appointment_id: string
          created_at: string
          created_by: string | null
          fee_applied: boolean
          from_starts_at: string
          id: string
          note: string | null
          reason_id: string | null
          to_starts_at: string
        }
        Insert: {
          account_id: string
          appointment_id: string
          created_at?: string
          created_by?: string | null
          fee_applied?: boolean
          from_starts_at: string
          id?: string
          note?: string | null
          reason_id?: string | null
          to_starts_at: string
        }
        Update: {
          account_id?: string
          appointment_id?: string
          created_at?: string
          created_by?: string | null
          fee_applied?: boolean
          from_starts_at?: string
          id?: string
          note?: string | null
          reason_id?: string | null
          to_starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_reschedules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_reschedules_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_reschedules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_reschedules_reason_id_fkey"
            columns: ["reason_id"]
            isOneToOne: false
            referencedRelation: "reschedule_reasons"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_type_overrides: {
        Row: {
          account_id: string
          appointment_type_id: string
          created_at: string
          duration_minutes: number | null
          id: string
          places_per_slot: number | null
          price_cents: number | null
          team_member_id: string
          updated_at: string
        }
        Insert: {
          account_id: string
          appointment_type_id: string
          created_at?: string
          duration_minutes?: number | null
          id?: string
          places_per_slot?: number | null
          price_cents?: number | null
          team_member_id: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          appointment_type_id?: string
          created_at?: string
          duration_minutes?: number | null
          id?: string
          places_per_slot?: number | null
          price_cents?: number | null
          team_member_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_type_overrides_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_type_overrides_appointment_type_id_fkey"
            columns: ["appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_type_overrides_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      addons: {
        Row: {
          annual_price_cents: number
          created_at: string
          id: string
          monthly_price_cents: number
          name: string
          stripe_annual_price_id: string | null
          stripe_monthly_price_id: string | null
        }
        Insert: {
          annual_price_cents: number
          created_at?: string
          id: string
          monthly_price_cents: number
          name: string
          stripe_annual_price_id?: string | null
          stripe_monthly_price_id?: string | null
        }
        Update: {
          annual_price_cents?: number
          created_at?: string
          id?: string
          monthly_price_cents?: number
          name?: string
          stripe_annual_price_id?: string | null
          stripe_monthly_price_id?: string | null
        }
        Relationships: []
      }
      appointment_type_staff_notes: {
        Row: {
          account_id: string
          id: string
          note: string
          updated_at: string
        }
        Insert: {
          account_id: string
          id: string
          note: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          id?: string
          note?: string
          updated_at?: string
        }
        Relationships: []
      }
      appointment_types: {
        Row: {
          account_id: string
          archived_at: string | null
          capacity_units: number
          class_capacity: number | null
          clinic_ids: string[]
          color: string
          cpt_code: string | null
          cpt_units: number
          created_at: string
          default_price_cents: number
          deposit_hours_to_pay: number | null
          deposit_on_every_booking: boolean
          deposit_reminder_hours: number
          duration_minutes: number
          for_minors: boolean
          for_referrals: boolean
          id: string
          invoice_concept: string | null
          name: string
          on_duty: boolean
          on_duty_choice: boolean
          online_bookable_by: string
          online_booking_enabled: boolean
          online_booking_windows: Json | null
          online_bypass_practitioner: boolean
          online_deposit_cents: number | null
          online_description: string | null
          online_max_days_ahead: number | null
          online_payment_required: boolean
          online_slots_per_day: number | null
          online_translations: Json | null
          places_per_slot: number
          practitioner_ids: string[]
          sort_order: number | null
          video_opens_minutes_before: number
          visit_mode: string
          stage: string | null
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          capacity_units?: number
          class_capacity?: number | null
          clinic_ids?: string[]
          color?: string
          cpt_code?: string | null
          cpt_units?: number
          created_at?: string
          default_price_cents?: number
          deposit_hours_to_pay?: number | null
          deposit_on_every_booking?: boolean
          deposit_reminder_hours?: number
          duration_minutes?: number
          for_minors?: boolean
          for_referrals?: boolean
          id?: string
          invoice_concept?: string | null
          name: string
          on_duty?: boolean
          on_duty_choice?: boolean
          online_bookable_by?: string
          online_booking_enabled?: boolean
          online_booking_windows?: Json | null
          online_bypass_practitioner?: boolean
          online_deposit_cents?: number | null
          online_description?: string | null
          online_max_days_ahead?: number | null
          online_payment_required?: boolean
          online_slots_per_day?: number | null
          online_translations?: Json | null
          places_per_slot?: number
          practitioner_ids?: string[]
          sort_order?: number | null
          video_opens_minutes_before?: number
          visit_mode?: string
          stage?: string | null
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          capacity_units?: number
          class_capacity?: number | null
          clinic_ids?: string[]
          color?: string
          cpt_code?: string | null
          cpt_units?: number
          created_at?: string
          default_price_cents?: number
          deposit_hours_to_pay?: number | null
          deposit_on_every_booking?: boolean
          deposit_reminder_hours?: number
          duration_minutes?: number
          for_minors?: boolean
          for_referrals?: boolean
          id?: string
          invoice_concept?: string | null
          name?: string
          on_duty?: boolean
          on_duty_choice?: boolean
          online_bookable_by?: string
          online_booking_enabled?: boolean
          online_booking_windows?: Json | null
          online_bypass_practitioner?: boolean
          online_deposit_cents?: number | null
          online_description?: string | null
          online_max_days_ahead?: number | null
          online_payment_required?: boolean
          online_slots_per_day?: number | null
          online_translations?: Json | null
          places_per_slot?: number
          practitioner_ids?: string[]
          sort_order?: number | null
          video_opens_minutes_before?: number
          visit_mode?: string
          stage?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_types_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      appointments: {
        Row: {
          class_session_id: string | null
          auto_confirmation_claimed_at: string | null
          account_id: string
          appointment_type_id: string | null
          checked_in_at: string | null
          clinic_id: string
          completed_at: string | null
          confirmation_sent_at: string | null
          confirmation_answered_at: string | null
          confirmation_status: string | null
          cancellation_reason: string | null
          created_at: string
          deleted_at: string | null
          deposit_invoice_id: string | null
          deposit_link_sent_at: string | null
          payment_due_at: string | null
          payment_reminded_at: string | null
          ends_at: string
          external_reference: string | null
          flow_checkout_at: string | null
          flow_with_practitioner_at: string | null
          id: string
          note: string | null
          patient_id: string
          practitioner_id: string | null
          practitioner_by_flow: boolean
          practitioner_name: string | null
          reminder_claimed_at: string | null
          reminder_sent_at: string | null
          rescheduled: boolean
          room_id: string | null
          same_day_info_sent_at: string | null
          source: string
          staff_alert_claimed_at: string | null
          starts_at: string
          status: string
        }
        Insert: {
          class_session_id?: string | null
          auto_confirmation_claimed_at?: string | null
          account_id: string
          appointment_type_id?: string | null
          checked_in_at?: string | null
          clinic_id: string
          completed_at?: string | null
          confirmation_sent_at?: string | null
          confirmation_answered_at?: string | null
          confirmation_status?: string | null
          cancellation_reason?: string | null
          created_at?: string
          deleted_at?: string | null
          deposit_invoice_id?: string | null
          deposit_link_sent_at?: string | null
          payment_due_at?: string | null
          payment_reminded_at?: string | null
          ends_at: string
          external_reference?: string | null
          flow_checkout_at?: string | null
          flow_with_practitioner_at?: string | null
          id?: string
          note?: string | null
          patient_id: string
          practitioner_id?: string | null
          practitioner_by_flow?: boolean
          practitioner_name?: string | null
          reminder_claimed_at?: string | null
          reminder_sent_at?: string | null
          rescheduled?: boolean
          room_id?: string | null
          same_day_info_sent_at?: string | null
          source?: string
          staff_alert_claimed_at?: string | null
          starts_at: string
          status?: string
        }
        Update: {
          class_session_id?: string | null
          auto_confirmation_claimed_at?: string | null
          account_id?: string
          appointment_type_id?: string | null
          checked_in_at?: string | null
          clinic_id?: string
          completed_at?: string | null
          confirmation_sent_at?: string | null
          confirmation_answered_at?: string | null
          confirmation_status?: string | null
          cancellation_reason?: string | null
          created_at?: string
          deleted_at?: string | null
          deposit_invoice_id?: string | null
          deposit_link_sent_at?: string | null
          payment_due_at?: string | null
          payment_reminded_at?: string | null
          ends_at?: string
          external_reference?: string | null
          flow_checkout_at?: string | null
          flow_with_practitioner_at?: string | null
          id?: string
          note?: string | null
          patient_id?: string
          practitioner_id?: string | null
          practitioner_by_flow?: boolean
          practitioner_name?: string | null
          reminder_claimed_at?: string | null
          reminder_sent_at?: string | null
          rescheduled?: boolean
          room_id?: string | null
          same_day_info_sent_at?: string | null
          source?: string
          staff_alert_claimed_at?: string | null
          starts_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointments_class_session_id_fkey"
            columns: ["class_session_id"]
            isOneToOne: false
            referencedRelation: "class_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_appointment_type_id_fkey"
            columns: ["appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "appointments_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "calendar_resources"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log_archives: {
        Row: {
          account_id: string
          created_at: string
          first_at: string
          id: string
          kind: string
          last_at: string
          path: string
          patient_ids: string[]
          row_count: number
          scrubbed_at: string | null
        }
        Insert: {
          account_id: string
          created_at?: string
          first_at: string
          id?: string
          kind: string
          last_at: string
          path: string
          patient_ids?: string[]
          row_count: number
          scrubbed_at?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string
          first_at?: string
          id?: string
          kind?: string
          last_at?: string
          path?: string
          patient_ids?: string[]
          row_count?: number
          scrubbed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_archives_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          account_id: string
          action: string
          actor: string | null
          actor_detail: string | null
          actor_name: string | null
          changes: Json | null
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          patient_id: string | null
          snapshot: Json | null
          summary: string
          team_member_id: string | null
        }
        Insert: {
          account_id: string
          action: string
          actor?: string | null
          actor_detail?: string | null
          actor_name?: string | null
          changes?: Json | null
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          patient_id?: string | null
          snapshot?: Json | null
          summary: string
          team_member_id?: string | null
        }
        Update: {
          account_id?: string
          action?: string
          actor?: string | null
          actor_detail?: string | null
          actor_name?: string | null
          changes?: Json | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          patient_id?: string | null
          snapshot?: Json | null
          summary?: string
          team_member_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_events: {
        Row: {
          account_id: string
          actor_name: string | null
          created_at: string
          event: string
          id: string
          ip: unknown
          team_member_id: string | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          account_id: string
          actor_name?: string | null
          created_at?: string
          event: string
          id?: string
          ip?: unknown
          team_member_id?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          account_id?: string
          actor_name?: string | null
          created_at?: string
          event?: string
          id?: string
          ip?: unknown
          team_member_id?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "auth_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_actions: {
        Row: {
          account_id: string
          action_type: string
          branch: string | null
          config: Json
          created_at: string
          id: string
          parent_id: string | null
          position: number
          rule_id: string
        }
        Insert: {
          account_id: string
          action_type: string
          branch?: string | null
          config?: Json
          created_at?: string
          id?: string
          parent_id?: string | null
          position?: number
          rule_id: string
        }
        Update: {
          account_id?: string
          action_type?: string
          branch?: string | null
          config?: Json
          created_at?: string
          id?: string
          parent_id?: string | null
          position?: number
          rule_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_actions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_actions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "automation_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_actions_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_birthday_sends: {
        Row: {
          account_id: string
          created_at: string
          local_date: string
          patient_id: string
          rule_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          local_date: string
          patient_id: string
          rule_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          local_date?: string
          patient_id?: string
          rule_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_birthday_sends_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_birthday_sends_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_birthday_sends_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_rule_sends: {
        Row: {
          appointment_id: string
          id: string
          rule_id: string
          sent_at: string
        }
        Insert: {
          appointment_id: string
          id?: string
          rule_id: string
          sent_at?: string
        }
        Update: {
          appointment_id?: string
          id?: string
          rule_id?: string
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_rule_sends_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_rule_sends_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_invoice_sends: {
        Row: {
          account_id: string
          invoice_id: string
          rule_id: string
          sent_at: string
        }
        Insert: {
          account_id: string
          invoice_id: string
          rule_id: string
          sent_at?: string
        }
        Update: {
          account_id?: string
          invoice_id?: string
          rule_id?: string
          sent_at?: string
        }
        Relationships: []
      }
      automation_rules: {
        Row: {
          account_id: string
          created_at: string
          dry_run: boolean
          created_by: string | null
          enabled: boolean
          entry_mode: string
          exit_on: string[]
          filters: Json
          id: string
          is_marketing: boolean
          service_reason: string | null
          name: string
          quiet_hours: Json | null
          segment: Json | null
          segment_last_run_at: string | null
          trigger: Json
          trigger_event: string
        }
        Insert: {
          account_id: string
          created_at?: string
          dry_run?: boolean
          created_by?: string | null
          enabled?: boolean
          entry_mode?: string
          exit_on?: string[]
          filters?: Json
          id?: string
          is_marketing?: boolean
          service_reason?: string | null
          name?: string
          quiet_hours?: Json | null
          segment?: Json | null
          segment_last_run_at?: string | null
          trigger?: Json
          trigger_event: string
        }
        Update: {
          account_id?: string
          created_at?: string
          dry_run?: boolean
          created_by?: string | null
          enabled?: boolean
          entry_mode?: string
          exit_on?: string[]
          filters?: Json
          id?: string
          is_marketing?: boolean
          service_reason?: string | null
          name?: string
          quiet_hours?: Json | null
          segment?: Json | null
          segment_last_run_at?: string | null
          trigger?: Json
          trigger_event?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_rules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_rules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_trigger_claims: {
        Row: {
          account_id: string
          claimed_at: string
          occurrence: string
          rule_id: string
          source_id: string
        }
        Insert: {
          account_id: string
          claimed_at?: string
          occurrence?: string
          rule_id: string
          source_id: string
        }
        Update: {
          account_id?: string
          claimed_at?: string
          occurrence?: string
          rule_id?: string
          source_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_trigger_claims_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_trigger_claims_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_run_events: {
        Row: {
          account_id: string
          action_id: string | null
          action_type: string | null
          actor_team_member_id: string | null
          created_at: string
          detail: string | null
          id: string
          outcome: string
          position: number | null
          run_id: string
          step_label: string | null
        }
        Insert: {
          account_id: string
          action_id?: string | null
          action_type?: string | null
          actor_team_member_id?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          outcome: string
          position?: number | null
          run_id: string
          step_label?: string | null
        }
        Update: {
          account_id?: string
          action_id?: string | null
          action_type?: string | null
          actor_team_member_id?: string | null
          created_at?: string
          detail?: string | null
          id?: string
          outcome?: string
          position?: number | null
          run_id?: string
          step_label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automation_run_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_run_events_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "automation_sequence_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_sequence_runs: {
        Row: {
          account_id: string
          appointment_id: string | null
          attempts: number
          branch_taken: string | null
          claimed_until: string | null
          context: Json
          current_action_id: string | null
          id: string
          last_error: string | null
          lead_id: string | null
          next_position: number
          patient_id: string | null
          resume_at: string
          rule_id: string
          started_at: string
          status: string
          stopped_reason: string | null
          updated_at: string
          wait_deadline: string | null
          waiting_for: string | null
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          attempts?: number
          branch_taken?: string | null
          claimed_until?: string | null
          context?: Json
          current_action_id?: string | null
          id?: string
          last_error?: string | null
          lead_id?: string | null
          next_position?: number
          patient_id?: string | null
          resume_at?: string
          rule_id: string
          started_at?: string
          status?: string
          stopped_reason?: string | null
          updated_at?: string
          wait_deadline?: string | null
          waiting_for?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          attempts?: number
          branch_taken?: string | null
          claimed_until?: string | null
          context?: Json
          current_action_id?: string | null
          id?: string
          last_error?: string | null
          lead_id?: string | null
          next_position?: number
          patient_id?: string | null
          resume_at?: string
          rule_id?: string
          started_at?: string
          status?: string
          stopped_reason?: string | null
          updated_at?: string
          wait_deadline?: string | null
          waiting_for?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automation_sequence_runs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_sequence_runs_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_sequence_runs_current_action_id_fkey"
            columns: ["current_action_id"]
            isOneToOne: false
            referencedRelation: "automation_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_sequence_runs_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_sequence_runs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_sequence_runs_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_blocks: {
        Row: {
          account_id: string
          clinic_id: string
          color: string | null
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          kind: string | null
          note: string | null
          practitioner_id: string | null
          public_holiday: string | null
          room_id: string | null
          series_id: string | null
          starts_at: string
        }
        Insert: {
          account_id: string
          clinic_id: string
          color?: string | null
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          kind?: string | null
          note?: string | null
          practitioner_id?: string | null
          public_holiday?: string | null
          room_id?: string | null
          series_id?: string | null
          starts_at: string
        }
        Update: {
          account_id?: string
          clinic_id?: string
          color?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          kind?: string | null
          note?: string | null
          practitioner_id?: string | null
          public_holiday?: string | null
          room_id?: string | null
          series_id?: string | null
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "availability_blocks_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_blocks_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "calendar_resources"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_discounts: {
        Row: {
          account_id: string
          amount_off_cents: number | null
          applied_at: string | null
          canceled_at: string | null
          created_at: string
          created_by: string | null
          id: string
          months: number
          note: string | null
          percent_off: number | null
          status: string
          stripe_coupon_id: string | null
          stripe_subscription_id: string | null
        }
        Insert: {
          account_id: string
          amount_off_cents?: number | null
          applied_at?: string | null
          canceled_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          months?: number
          note?: string | null
          percent_off?: number | null
          status?: string
          stripe_coupon_id?: string | null
          stripe_subscription_id?: string | null
        }
        Update: {
          account_id?: string
          amount_off_cents?: number | null
          applied_at?: string | null
          canceled_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          months?: number
          note?: string | null
          percent_off?: number | null
          status?: string
          stripe_coupon_id?: string | null
          stripe_subscription_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "billing_discounts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_attribution: {
        Row: {
          account_id: string
          appointment_id: string
          click_id: string | null
          click_id_source: string | null
          created_at: string
          landing_path: string | null
          referrer: string | null
          utm_campaign: string | null
          utm_content: string | null
          utm_medium: string | null
          utm_source: string | null
          utm_term: string | null
        }
        Insert: {
          account_id: string
          appointment_id: string
          click_id?: string | null
          click_id_source?: string | null
          created_at?: string
          landing_path?: string | null
          referrer?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string
          click_id?: string | null
          click_id_source?: string | null
          created_at?: string
          landing_path?: string | null
          referrer?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_attribution_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_attribution_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: true
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_bands: {
        Row: {
          account_id: string
          clinic_id: string
          color: string | null
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          note: string | null
          practitioner_id: string | null
          room_id: string | null
          series_id: string | null
          starts_at: string
        }
        Insert: {
          account_id: string
          clinic_id: string
          color?: string | null
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          note?: string | null
          practitioner_id?: string | null
          room_id?: string | null
          series_id?: string | null
          starts_at: string
        }
        Update: {
          account_id?: string
          clinic_id?: string
          color?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          note?: string | null
          practitioner_id?: string | null
          room_id?: string | null
          series_id?: string | null
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_bands_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_bands_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_bands_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_bands_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_bands_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "calendar_resources"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_resources: {
        Row: {
          account_id: string
          clinic_id: string
          created_at: string
          id: string
          name: string
        }
        Insert: {
          account_id: string
          clinic_id: string
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          account_id?: string
          clinic_id?: string
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_resources_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_resources_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      care_plan_templates: {
        Row: {
          account_id: string
          created_at: string
          frequency_unit: string
          frequency_value: number
          id: string
          is_maintenance: boolean
          name: string
          next_phases: Json
          payment_kind: string
          sort_order: number
          total_visits: number | null
          updated_at: string
          visit_markers: Json
          visits_per_period: number
        }
        Insert: {
          account_id: string
          created_at?: string
          frequency_unit?: string
          frequency_value?: number
          id?: string
          is_maintenance?: boolean
          name: string
          next_phases?: Json
          payment_kind?: string
          sort_order?: number
          total_visits?: number | null
          updated_at?: string
          visit_markers?: Json
          visits_per_period?: number
        }
        Update: {
          account_id?: string
          created_at?: string
          frequency_unit?: string
          frequency_value?: number
          id?: string
          is_maintenance?: boolean
          name?: string
          next_phases?: Json
          payment_kind?: string
          sort_order?: number
          total_visits?: number | null
          updated_at?: string
          visit_markers?: Json
          visits_per_period?: number
        }
        Relationships: [
          {
            foreignKeyName: "care_plan_templates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      care_plans: {
        Row: {
          account_id: string
          created_at: string
          ended_at: string | null
          created_by: string | null
          external_reference: string | null
          frequency_unit: string
          frequency_value: number
          id: string
          name: string
          next_phases: Json
          package_purchase_id: string | null
          patient_membership_id: string | null
          payment_kind: string
          patient_id: string
          started_at: string
          total_visits: number | null
          visit_markers: Json
          visits_per_period: number
        }
        Insert: {
          account_id: string
          created_at?: string
          ended_at?: string | null
          created_by?: string | null
          external_reference?: string | null
          frequency_unit?: string
          frequency_value?: number
          id?: string
          name?: string
          next_phases?: Json
          package_purchase_id?: string | null
          patient_membership_id?: string | null
          payment_kind?: string
          patient_id: string
          started_at?: string
          total_visits?: number | null
          visit_markers?: Json
          visits_per_period?: number
        }
        Update: {
          account_id?: string
          created_at?: string
          ended_at?: string | null
          created_by?: string | null
          external_reference?: string | null
          frequency_unit?: string
          frequency_value?: number
          id?: string
          name?: string
          next_phases?: Json
          package_purchase_id?: string | null
          patient_membership_id?: string | null
          payment_kind?: string
          patient_id?: string
          started_at?: string
          total_visits?: number | null
          visit_markers?: Json
          visits_per_period?: number
        }
        Relationships: [
          {
            foreignKeyName: "care_plans_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_plans_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_plans_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "care_plans_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "care_plans_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "care_plans_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      care_stop_reasons: {
        Row: {
          account_id: string
          created_at: string
          id: string
          name: string
          sort_order: number
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          name: string
          sort_order?: number
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "care_stop_reasons_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_movements: {
        Row: {
          account_id: string
          amount_cents: number
          clinic_id: string | null
          created_at: string
          id: string
          note: string | null
          team_member_id: string
          type: string
        }
        Insert: {
          account_id: string
          amount_cents: number
          clinic_id?: string | null
          created_at?: string
          id?: string
          note?: string | null
          team_member_id: string
          type: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          clinic_id?: string | null
          created_at?: string
          id?: string
          note?: string | null
          team_member_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_movements_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_movements_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_movements_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_shifts: {
        Row: {
          account_id: string
          closed_at: string | null
          closed_by: string | null
          counted_cash_cents: number | null
          expected_cash_cents: number | null
          id: string
          note: string | null
          late_closed_at: string | null
          late_closed_by: string | null
          opened_at: string
          opened_by: string
          opening_float_cents: number
        }
        Insert: {
          account_id: string
          closed_at?: string | null
          closed_by?: string | null
          counted_cash_cents?: number | null
          expected_cash_cents?: number | null
          id?: string
          note?: string | null
          late_closed_at?: string | null
          late_closed_by?: string | null
          opened_at?: string
          opened_by: string
          opening_float_cents?: number
        }
        Update: {
          account_id?: string
          closed_at?: string | null
          closed_by?: string | null
          counted_cash_cents?: number | null
          expected_cash_cents?: number | null
          id?: string
          note?: string | null
          late_closed_at?: string | null
          late_closed_by?: string | null
          opened_at?: string
          opened_by?: string
          opening_float_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "cash_shifts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_shifts_closed_by_fkey"
            columns: ["closed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_shifts_opened_by_fkey"
            columns: ["opened_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_spend: {
        Row: {
          account_id: string
          amount_cents: number
          channel: string
          conversions: number | null
          created_at: string
          id: string
          period_month: string
          source: string
          updated_at: string
        }
        Insert: {
          account_id: string
          amount_cents: number
          channel: string
          conversions?: number | null
          created_at?: string
          id?: string
          period_month: string
          source?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          channel?: string
          conversions?: number | null
          created_at?: string
          id?: string
          period_month?: string
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_spend_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      check_in_portals: {
        Row: {
          account_id: string
          clinic_id: string
          created_at: string
          identify_by: string
          language: string
          not_found_message: string | null
          success_message: string | null
          token: string
          welcome_message: string | null
        }
        Insert: {
          account_id: string
          clinic_id: string
          created_at?: string
          identify_by?: string
          language?: string
          not_found_message?: string | null
          success_message?: string | null
          token: string
          welcome_message?: string | null
        }
        Update: {
          account_id?: string
          clinic_id?: string
          created_at?: string
          identify_by?: string
          language?: string
          not_found_message?: string | null
          success_message?: string | null
          token?: string
          welcome_message?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "check_in_portals_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "check_in_portals_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: true
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      class_sessions: {
        Row: {
          account_id: string
          appointment_type_id: string
          cancelled_at: string | null
          capacity: number
          clinic_id: string
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          practitioner_id: string
          room_id: string | null
          starts_at: string
        }
        Insert: {
          account_id: string
          appointment_type_id: string
          cancelled_at?: string | null
          capacity: number
          clinic_id: string
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          practitioner_id: string
          room_id?: string | null
          starts_at: string
        }
        Update: {
          account_id?: string
          appointment_type_id?: string
          cancelled_at?: string | null
          capacity?: number
          clinic_id?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          practitioner_id?: string
          room_id?: string | null
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_sessions_appointment_type_id_fkey"
            columns: ["appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_sessions_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_sessions_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "calendar_resources"
            referencedColumns: ["id"]
          },
        ]
      }
      clinic_referral_rewards: {
        Row: {
          account_id: string
          amount_cents: number | null
          applied_at: string | null
          created_at: string
          id: string
          referred_account_id: string
          role: string
          status: string
          stripe_coupon_id: string | null
          stripe_invoice_id: string | null
        }
        Insert: {
          account_id: string
          amount_cents?: number | null
          applied_at?: string | null
          created_at?: string
          id?: string
          referred_account_id: string
          role: string
          status?: string
          stripe_coupon_id?: string | null
          stripe_invoice_id?: string | null
        }
        Update: {
          account_id?: string
          amount_cents?: number | null
          applied_at?: string | null
          created_at?: string
          id?: string
          referred_account_id?: string
          role?: string
          status?: string
          stripe_coupon_id?: string | null
          stripe_invoice_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clinic_referral_rewards_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clinic_referral_rewards_referred_account_id_fkey"
            columns: ["referred_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      clinics: {
        Row: {
          account_id: string
          archived_at: string | null
          address: string | null
          business_hours: Json
          country: string
          created_at: string
          email: string | null
          holiday_region: string | null
          holidays_auto: boolean
          holidays_loaded_through: string | null
          id: string
          invoice_footer_text: string | null
          legal_name: string | null
          logo_storage_path: string | null
          name: string
          online_booking_enabled: boolean
          open_room: boolean
          phone: string | null
          slot_duration_minutes: number
          tax_id: string | null
          timezone: string
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          address?: string | null
          business_hours?: Json
          country?: string
          created_at?: string
          email?: string | null
          holiday_region?: string | null
          holidays_auto?: boolean
          holidays_loaded_through?: string | null
          id?: string
          invoice_footer_text?: string | null
          legal_name?: string | null
          logo_storage_path?: string | null
          name: string
          online_booking_enabled?: boolean
          open_room?: boolean
          phone?: string | null
          slot_duration_minutes?: number
          tax_id?: string | null
          timezone?: string
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          address?: string | null
          business_hours?: Json
          country?: string
          created_at?: string
          email?: string | null
          holiday_region?: string | null
          holidays_auto?: boolean
          holidays_loaded_through?: string | null
          id?: string
          invoice_footer_text?: string | null
          legal_name?: string | null
          logo_storage_path?: string | null
          name?: string
          online_booking_enabled?: boolean
          open_room?: boolean
          phone?: string | null
          slot_duration_minutes?: number
          tax_id?: string | null
          timezone?: string
        }
        Relationships: [
          {
            foreignKeyName: "clinics_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_log: {
        Row: {
          account_id: string
          action: string
          appointment_id: string | null
          created_at: string
          created_by: string | null
          external_reference: string | null
          id: string
          note: string | null
          patient_id: string
        }
        Insert: {
          account_id: string
          action: string
          appointment_id?: string | null
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          note?: string | null
          patient_id: string
        }
        Update: {
          account_id?: string
          action?: string
          appointment_id?: string | null
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          note?: string | null
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "contact_log_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_log_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_log_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_log_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "contact_log_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "contact_log_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_log_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      custom_reports: {
        Row: {
          account_id: string
          config: Json
          created_at: string
          created_by: string | null
          id: string
          name: string
        }
        Insert: {
          account_id: string
          config: Json
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
        }
        Update: {
          account_id?: string
          config?: Json
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_reports_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "custom_reports_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      device_push_tokens: {
        Row: {
          created_at: string
          fcm_token: string
          id: string
          platform: string
          user_id: string
        }
        Insert: {
          created_at?: string
          fcm_token: string
          id?: string
          platform: string
          user_id: string
        }
        Update: {
          created_at?: string
          fcm_token?: string
          id?: string
          platform?: string
          user_id?: string
        }
        Relationships: []
      }
      doc_templates: {
        Row: {
          account_id: string
          category: string | null
          created_at: string
          created_by: string | null
          external_reference: string | null
          fields: Json
          id: string
          title: string
          translations: Json
          language: string | null
          translation_of: string | null
          updated_at: string
          updated_by: string | null
          valid_months: number | null
        }
        Insert: {
          account_id: string
          category?: string | null
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          fields?: Json
          id?: string
          title?: string
          translations?: Json
          language?: string | null
          translation_of?: string | null
          updated_at?: string
          updated_by?: string | null
          valid_months?: number | null
        }
        Update: {
          account_id?: string
          category?: string | null
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          fields?: Json
          id?: string
          title?: string
          translations?: Json
          language?: string | null
          translation_of?: string | null
          updated_at?: string
          updated_by?: string | null
          valid_months?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "doc_templates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doc_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doc_templates_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      factura_number_sequences: {
        Row: {
          account_id: string
          next_number: number
          series: string
          updated_at: string
          year: number
        }
        Insert: {
          account_id: string
          next_number?: number
          series?: string
          updated_at?: string
          year: number
        }
        Update: {
          account_id?: string
          next_number?: number
          series?: string
          updated_at?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "factura_number_sequences_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      email_messages: {
        Row: {
          account_id: string
          bounce_kind: string | null
          bounced_at: string | null
          click_count: number
          complained_at: string | null
          delivered_at: string | null
          dry_run: boolean
          failed_at: string | null
          failure_reason: string | null
          first_clicked_at: string | null
          first_opened_at: string | null
          id: string
          last_event_at: string | null
          lead_id: string | null
          automation_action_id: string | null
          open_count: number
          patient_id: string | null
          provider_message_id: string | null
          recipient_email: string
          rule_id: string | null
          sent_at: string
          subject: string | null
        }
        Insert: {
          account_id: string
          bounce_kind?: string | null
          bounced_at?: string | null
          click_count?: number
          complained_at?: string | null
          delivered_at?: string | null
          dry_run?: boolean
          failed_at?: string | null
          failure_reason?: string | null
          first_clicked_at?: string | null
          first_opened_at?: string | null
          id?: string
          last_event_at?: string | null
          lead_id?: string | null
          automation_action_id?: string | null
          open_count?: number
          patient_id?: string | null
          provider_message_id?: string | null
          recipient_email: string
          rule_id?: string | null
          sent_at?: string
          subject?: string | null
        }
        Update: {
          account_id?: string
          bounce_kind?: string | null
          bounced_at?: string | null
          click_count?: number
          complained_at?: string | null
          delivered_at?: string | null
          dry_run?: boolean
          failed_at?: string | null
          failure_reason?: string | null
          first_clicked_at?: string | null
          first_opened_at?: string | null
          id?: string
          last_event_at?: string | null
          lead_id?: string | null
          automation_action_id?: string | null
          open_count?: number
          patient_id?: string | null
          provider_message_id?: string | null
          recipient_email?: string
          rule_id?: string | null
          sent_at?: string
          subject?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_messages_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      email_templates: {
        Row: {
          id: string
          account_id: string
          name: string
          subject: string
          design: Json
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          account_id: string
          name: string
          subject?: string
          design: Json
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          account_id?: string
          name?: string
          subject?: string
          design?: Json
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_templates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      factura_records: {
        Row: {
          account_id: string
          created_at: string
          environment: string
          cuota_total_cents: number
          factura_id: string
          generated_at: string
          huella: string
          huella_spec_version: string
          id: string
          importe_total_cents: number
          invoice_type: string
          issued_on: string
          issuer_nif: string
          previous_huella: string | null
          record_type: string
          sequence: number
          serie_number: string
        }
        Insert: {
          account_id: string
          created_at?: string
          environment?: string
          cuota_total_cents: number
          factura_id: string
          generated_at?: string
          huella: string
          huella_spec_version?: string
          id?: string
          importe_total_cents: number
          invoice_type: string
          issued_on: string
          issuer_nif: string
          previous_huella?: string | null
          record_type?: string
          sequence?: number
          serie_number: string
        }
        Update: {
          huella_spec_version?: string
        }
        Relationships: [
          {
            foreignKeyName: "factura_records_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      factura_record_submissions: {
        Row: {
          account_id: string
          aeat_csv: string | null
          attempt: number
          created_at: string
          error_code: string | null
          error_message: string | null
          factura_record_id: string
          id: string
          repeats: number
          request_id: string | null
          responded_at: string | null
          sent_at: string | null
          status: string
          wait_seconds: number | null
        }
        Insert: {
          account_id: string
          aeat_csv?: string | null
          attempt: number
          created_at?: string
          error_code?: string | null
          error_message?: string | null
          factura_record_id: string
          id?: string
          repeats?: number
          request_id?: string | null
          responded_at?: string | null
          sent_at?: string | null
          status: string
          wait_seconds?: number | null
        }
        Update: {
          aeat_csv?: string | null
          error_code?: string | null
          error_message?: string | null
          repeats?: number
          responded_at?: string | null
          sent_at?: string | null
          status?: string
          wait_seconds?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "factura_record_submissions_factura_record_id_fkey"
            columns: ["factura_record_id"]
            isOneToOne: false
            referencedRelation: "factura_records"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_exercise_logs: {
        Row: {
          account_id: string
          created_at: string
          done_on: string
          id: string
          patient_exercise_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          done_on: string
          id?: string
          patient_exercise_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          done_on?: string
          id?: string
          patient_exercise_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_exercise_logs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercise_logs_patient_exercise_id_fkey"
            columns: ["patient_exercise_id"]
            isOneToOne: false
            referencedRelation: "patient_exercises"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_exercise_schedules: {
        Row: {
          account_id: string
          counts_from: string
          created_at: string
          created_by: string | null
          ended_at: string | null
          id: string
          name: string
          next_from_visit: number | null
          patient_id: string
          schedule_id: string | null
          source_type_id: string | null
          steps: Json
        }
        Insert: {
          account_id: string
          counts_from: string
          created_at?: string
          created_by?: string | null
          ended_at?: string | null
          id?: string
          name: string
          next_from_visit?: number | null
          patient_id: string
          schedule_id?: string | null
          source_type_id?: string | null
          steps: Json
        }
        Update: {
          account_id?: string
          counts_from?: string
          created_at?: string
          created_by?: string | null
          ended_at?: string | null
          id?: string
          name?: string
          next_from_visit?: number | null
          patient_id?: string
          schedule_id?: string | null
          source_type_id?: string | null
          steps?: Json
        }
        Relationships: [
          {
            foreignKeyName: "patient_exercise_schedules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercise_schedules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercise_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_exercise_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_exercise_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercise_schedules_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "exercise_schedules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercise_schedules_source_type_id_fkey"
            columns: ["source_type_id"]
            isOneToOne: false
            referencedRelation: "patient_types"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_exercises: {
        Row: {
          account_id: string
          assigned_by: string | null
          created_at: string
          ended_at: string | null
          external_reference: string | null
          exercise_id: string
          frequency: string | null
          id: string
          instructions_updated_at: string | null
          notes: string | null
          patient_id: string
          patient_schedule_id: string | null
          progressive: boolean
          reps: string | null
          sets: number | null
          source_type_id: string | null
        }
        Insert: {
          account_id: string
          assigned_by?: string | null
          created_at?: string
          ended_at?: string | null
          external_reference?: string | null
          exercise_id: string
          frequency?: string | null
          id?: string
          instructions_updated_at?: string | null
          notes?: string | null
          patient_id: string
          patient_schedule_id?: string | null
          progressive?: boolean
          reps?: string | null
          sets?: number | null
          source_type_id?: string | null
        }
        Update: {
          account_id?: string
          assigned_by?: string | null
          created_at?: string
          ended_at?: string | null
          external_reference?: string | null
          exercise_id?: string
          frequency?: string | null
          id?: string
          instructions_updated_at?: string | null
          notes?: string | null
          patient_id?: string
          patient_schedule_id?: string | null
          progressive?: boolean
          reps?: string | null
          sets?: number | null
          source_type_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_exercises_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercises_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercises_exercise_id_fkey"
            columns: ["exercise_id"]
            isOneToOne: false
            referencedRelation: "exercises"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercises_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_exercises_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_exercises_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercises_patient_schedule_id_fkey"
            columns: ["patient_schedule_id"]
            isOneToOne: false
            referencedRelation: "patient_exercise_schedules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_exercises_source_type_id_fkey"
            columns: ["source_type_id"]
            isOneToOne: false
            referencedRelation: "patient_types"
            referencedColumns: ["id"]
          },
        ]
      }
      verifactu_delegations: {
        Row: {
          account_id: string
          route: string
          requested_at: string
          requested_by: string | null
          signed_document_base64: string | null
          signed_document_name: string | null
          signed_document_uploaded_at: string | null
          accepted_at: string | null
          accepted_by: string | null
          signer_name: string | null
          signer_nif: string | null
          signer_id_base64: string | null
          signer_id_name: string | null
          signer_id_mime: string | null
          returned_at: string | null
          returned_by: string | null
          return_reason: string | null
        }
        Insert: {
          account_id: string
          route: string
          requested_at?: string
          requested_by?: string | null
          signed_document_base64?: string | null
          signed_document_name?: string | null
          signed_document_uploaded_at?: string | null
          accepted_at?: string | null
          accepted_by?: string | null
          signer_name?: string | null
          signer_nif?: string | null
          signer_id_base64?: string | null
          signer_id_name?: string | null
          signer_id_mime?: string | null
          returned_at?: string | null
          returned_by?: string | null
          return_reason?: string | null
        }
        Update: {
          account_id?: string
          route?: string
          requested_at?: string
          requested_by?: string | null
          signed_document_base64?: string | null
          signed_document_name?: string | null
          signed_document_uploaded_at?: string | null
          accepted_at?: string | null
          accepted_by?: string | null
          signer_name?: string | null
          signer_nif?: string | null
          signer_id_base64?: string | null
          signer_id_name?: string | null
          signer_id_mime?: string | null
          returned_at?: string | null
          returned_by?: string | null
          return_reason?: string | null
        }
        Relationships: []
      }
      import_jobs: {
        Row: {
          id: string
          account_id: string
          clinic_id: string | null
          source: string
          steps: string[]
          options: Json
          status: string
          step_index: number
          progress: Json
          results: Json
          error: string | null
          cancel_requested: boolean
          started_by: string | null
          locked_until: string | null
          slices: number
          created_at: string
          started_at: string | null
          finished_at: string | null
          notified_at: string | null
        }
        Insert: {
          id?: string
          account_id: string
          clinic_id?: string | null
          source: string
          steps: string[]
          options?: Json
          status?: string
          step_index?: number
          progress?: Json
          results?: Json
          error?: string | null
          cancel_requested?: boolean
          started_by?: string | null
          locked_until?: string | null
          slices?: number
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
          notified_at?: string | null
        }
        Update: {
          id?: string
          account_id?: string
          clinic_id?: string | null
          source?: string
          steps?: string[]
          options?: Json
          status?: string
          step_index?: number
          progress?: Json
          results?: Json
          error?: string | null
          cancel_requested?: boolean
          started_by?: string | null
          locked_until?: string | null
          slices?: number
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
          notified_at?: string | null
        }
        Relationships: []
      }
      import_snapshots: {
        Row: { account_id: string; source: string; key: string; data: Json; updated_at: string }
        Insert: { account_id: string; source: string; key: string; data: Json; updated_at?: string }
        Update: { account_id?: string; source?: string; key?: string; data?: Json; updated_at?: string }
        Relationships: []
      }
      verifactu_alerts: {
        Row: { id: string; account_id: string; kind: string; key: string; sent_at: string }
        Insert: { id?: string; account_id: string; kind: string; key: string; sent_at?: string }
        Update: { id?: string; account_id?: string; kind?: string; key?: string; sent_at?: string }
        Relationships: []
      }
      verifactu_platform: {
        Row: { singleton: boolean; account_id: string }
        Insert: { singleton?: boolean; account_id: string }
        Update: { singleton?: boolean; account_id?: string }
        Relationships: []
      }
      verifactu_certificates: {
        Row: {
          account_id: string
          certificate_type: string
          not_after: string | null
          pkcs12_base64: string
          subject: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          certificate_type?: string
          not_after?: string | null
          pkcs12_base64: string
          subject?: string | null
          updated_at?: string
        }
        Update: {
          certificate_type?: string
          not_after?: string | null
          pkcs12_base64?: string
          subject?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "verifactu_certificates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      facturas: {
        Row: {
          rectification_type: string | null
          rectified_base_cents: number | null
          rectified_tax_cents: number | null
          account_id: string
          amount_cents: number
          created_at: string
          created_by: string | null
          description: string
          id: string
          issued_at: string
          kind: string
          number: string
          patient_id: string
          payment_id: string | null
          rectifies_factura_id: string | null
          tax_base_cents: number
          tax_rate_bp: number
          tax_amount_cents: number
          tax_exemption_code: string | null
          tax_type: string
          recipient_address: string | null
          recipient_name: string | null
          recipient_nif: string | null
          issuer_address: string | null
          issuer_clinic_id: string | null
          issuer_footer_text: string | null
          issuer_legal_name: string | null
          issuer_logo_storage_path: string | null
          issuer_name: string | null
          issuer_tax_id: string | null
          recipient_patient_id: string | null
          annulled_at: string | null
          annulled_by: string | null
          annulment_reason: string | null
        }
        Insert: {
          rectification_type?: string | null
          rectified_base_cents?: number | null
          rectified_tax_cents?: number | null
          account_id: string
          amount_cents: number
          created_at?: string
          created_by?: string | null
          description: string
          id?: string
          issued_at?: string
          kind?: string
          number: string
          patient_id: string
          payment_id?: string | null
          rectifies_factura_id?: string | null
          tax_base_cents?: number
          tax_rate_bp?: number
          tax_amount_cents?: number
          tax_exemption_code?: string | null
          tax_type?: string
          recipient_address?: string | null
          recipient_name?: string | null
          recipient_nif?: string | null
          issuer_address?: string | null
          issuer_clinic_id?: string | null
          issuer_footer_text?: string | null
          issuer_legal_name?: string | null
          issuer_logo_storage_path?: string | null
          issuer_name?: string | null
          issuer_tax_id?: string | null
          recipient_patient_id?: string | null
          annulled_at?: string | null
          annulled_by?: string | null
          annulment_reason?: string | null
        }
        Update: {
          rectification_type?: string | null
          rectified_base_cents?: number | null
          rectified_tax_cents?: number | null
          account_id?: string
          amount_cents?: number
          created_at?: string
          created_by?: string | null
          description?: string
          id?: string
          issued_at?: string
          kind?: string
          number?: string
          patient_id?: string
          payment_id?: string | null
          rectifies_factura_id?: string | null
          tax_base_cents?: number
          tax_rate_bp?: number
          tax_amount_cents?: number
          tax_exemption_code?: string | null
          tax_type?: string
          recipient_address?: string | null
          recipient_name?: string | null
          recipient_nif?: string | null
          issuer_address?: string | null
          issuer_clinic_id?: string | null
          issuer_footer_text?: string | null
          issuer_legal_name?: string | null
          issuer_logo_storage_path?: string | null
          issuer_name?: string | null
          issuer_tax_id?: string | null
          recipient_patient_id?: string | null
          annulled_at?: string | null
          annulled_by?: string | null
          annulment_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "facturas_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "facturas_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "facturas_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "facturas_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "facturas_rectifies_factura_id_fkey"
            columns: ["rectifies_factura_id"]
            isOneToOne: false
            referencedRelation: "facturas"
            referencedColumns: ["id"]
          },
        ]
      }
      help_assistant_messages: {
        Row: {
          account_id: string
          body: string
          conversation_id: string | null
          created_at: string
          feedback: string | null
          id: string
          image_path: string | null
          offer_human: boolean
          payload: Json | null
          role: string
          screen: string | null
          sources: string[] | null
          team_member_id: string
        }
        Insert: {
          account_id: string
          body: string
          conversation_id?: string | null
          created_at?: string
          feedback?: string | null
          id?: string
          image_path?: string | null
          offer_human?: boolean
          payload?: Json | null
          role: string
          screen?: string | null
          sources?: string[] | null
          team_member_id: string
        }
        Update: {
          account_id?: string
          body?: string
          conversation_id?: string | null
          created_at?: string
          feedback?: string | null
          id?: string
          image_path?: string | null
          offer_human?: boolean
          payload?: Json | null
          role?: string
          screen?: string | null
          sources?: string[] | null
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "help_assistant_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "help_assistant_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "help_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "help_assistant_messages_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      help_conversations: {
        Row: {
          account_id: string
          created_at: string
          handed_over_at: string | null
          id: string
          last_message_at: string
          support_conversation_id: string | null
          team_member_id: string
          title: string
        }
        Insert: {
          account_id: string
          created_at?: string
          handed_over_at?: string | null
          id?: string
          last_message_at?: string
          support_conversation_id?: string | null
          team_member_id: string
          title: string
        }
        Update: {
          account_id?: string
          created_at?: string
          handed_over_at?: string | null
          id?: string
          last_message_at?: string
          support_conversation_id?: string | null
          team_member_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "help_conversations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "help_conversations_support_conversation_id_fkey"
            columns: ["support_conversation_id"]
            isOneToOne: false
            referencedRelation: "support_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "help_conversations_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_line_items: {
        Row: {
          account_id: string
          description: string
          id: string
          invoice_id: string
          list_price_cents: number | null
          package_purchase_id: string | null
          price_cents: number
          price_change_reason: string | null
          quantity: number
          service_id: string | null
        }
        Insert: {
          account_id: string
          description: string
          id?: string
          invoice_id: string
          list_price_cents?: number | null
          package_purchase_id?: string | null
          price_cents?: number
          price_change_reason?: string | null
          quantity?: number
          service_id?: string | null
        }
        Update: {
          account_id?: string
          description?: string
          id?: string
          invoice_id?: string
          list_price_cents?: number | null
          package_purchase_id?: string | null
          price_cents?: number
          price_change_reason?: string | null
          quantity?: number
          service_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_line_items_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_line_items_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: false
            referencedRelation: "package_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_line_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_line_items_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services_products"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_number_sequences: {
        Row: {
          account_id: string
          next_number: number
          prefix: string
          updated_at: string
        }
        Insert: {
          account_id: string
          next_number: number
          prefix: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          next_number?: number
          prefix?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_number_sequences_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          account_id: string
          appointment_id: string | null
          created_at: string
          external_reference: string | null
          id: string
          invoice_number: string
          is_refund: boolean
          patient_id: string
          refunds_invoice_id: string | null
          refunds_payment_id: string | null
          status: string
          total_cents: number
          pay_token: string | null
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          created_at?: string
          external_reference?: string | null
          id?: string
          invoice_number: string
          is_refund?: boolean
          patient_id: string
          refunds_invoice_id?: string | null
          refunds_payment_id?: string | null
          status?: string
          total_cents?: number
          pay_token?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          created_at?: string
          external_reference?: string | null
          id?: string
          invoice_number?: string
          is_refund?: boolean
          patient_id?: string
          refunds_invoice_id?: string | null
          refunds_payment_id?: string | null
          status?: string
          total_cents?: number
          pay_token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "invoices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "invoices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "invoices_refunds_invoice_id_fkey"
            columns: ["refunds_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_refunds_payment_id_fkey"
            columns: ["refunds_payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_ad_page_tokens: {
        Row: {
          access_token: string
          account_id: string
          page_id: string
          updated_at: string
        }
        Insert: {
          access_token: string
          account_id: string
          page_id: string
          updated_at?: string
        }
        Update: {
          access_token?: string
          account_id?: string
          page_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_ad_page_tokens_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_ad_page_tokens_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: true
            referencedRelation: "lead_ad_pages"
            referencedColumns: ["page_id"]
          },
        ]
      }
      lead_ad_pages: {
        Row: {
          account_id: string
          connected_at: string
          connected_by: string | null
          form_submission_is_consent: boolean
          id: string
          last_error: string | null
          last_error_at: string | null
          last_lead_at: string | null
          last_synced_at: string | null
          page_id: string
          page_name: string | null
        }
        Insert: {
          account_id: string
          connected_at?: string
          connected_by?: string | null
          form_submission_is_consent?: boolean
          id?: string
          last_error?: string | null
          last_error_at?: string | null
          last_lead_at?: string | null
          last_synced_at?: string | null
          page_id: string
          page_name?: string | null
        }
        Update: {
          account_id?: string
          connected_at?: string
          connected_by?: string | null
          form_submission_is_consent?: boolean
          id?: string
          last_error?: string | null
          last_error_at?: string | null
          last_lead_at?: string | null
          last_synced_at?: string | null
          page_id?: string
          page_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_ad_pages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_ad_pages_connected_by_fkey"
            columns: ["connected_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_attribution: {
        Row: {
          account_id: string
          ad: string | null
          audience: string | null
          campaign: string | null
          cost_cents: number | null
          created_at: string
          first_touch: string | null
          last_touch: string | null
          lead_id: string
          updated_at: string
        }
        Insert: {
          account_id: string
          ad?: string | null
          audience?: string | null
          campaign?: string | null
          cost_cents?: number | null
          created_at?: string
          first_touch?: string | null
          last_touch?: string | null
          lead_id: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          ad?: string | null
          audience?: string | null
          campaign?: string | null
          cost_cents?: number | null
          created_at?: string
          first_touch?: string | null
          last_touch?: string | null
          lead_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_attribution_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_attribution_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: true
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_events: {
        Row: {
          account_id: string
          body: Json | null
          created_at: string
          detail: string | null
          id: string
          kind: string
          lead_id: string
          occurred_at: string
          title: string
        }
        Insert: {
          account_id: string
          body?: Json | null
          created_at?: string
          detail?: string | null
          id?: string
          kind: string
          lead_id: string
          occurred_at?: string
          title: string
        }
        Update: {
          account_id?: string
          body?: Json | null
          created_at?: string
          detail?: string | null
          id?: string
          kind?: string
          lead_id?: string
          occurred_at?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_events_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          account_id: string
          ai_draft_body: string | null
          ai_draft_created_at: string | null
          ai_drafted_through_at: string | null
          ai_handling: boolean
          ai_state: string
          ai_taken_over_at: string | null
          ai_taken_over_by: string | null
          channel: string
          clinic_id: string | null
          converted_at: string | null
          created_at: string
          deleted_at: string | null
          email: string | null
          estimated_value_cents: number | null
          external_id: string | null
          external_source: string | null
          full_name: string
          marketing_consent_at: string | null
          marketing_consent_source: string | null
          furthest_stage: string
          id: string
          owner_team_member_id: string | null
          patient_id: string | null
          phone: string | null
          photo_checked_at: string | null
          photo_storage_path: string | null
          reference: string
          source: string | null
          stage: string
          stage_changed_at: string
          updated_at: string
        }
        Insert: {
          account_id: string
          ai_draft_body?: string | null
          ai_draft_created_at?: string | null
          ai_drafted_through_at?: string | null
          ai_handling?: boolean
          ai_state?: string
          ai_taken_over_at?: string | null
          ai_taken_over_by?: string | null
          channel: string
          clinic_id?: string | null
          converted_at?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          estimated_value_cents?: number | null
          external_id?: string | null
          external_source?: string | null
          full_name: string
          marketing_consent_at?: string | null
          marketing_consent_source?: string | null
          furthest_stage?: string
          id?: string
          owner_team_member_id?: string | null
          patient_id?: string | null
          phone?: string | null
          photo_checked_at?: string | null
          photo_storage_path?: string | null
          reference: string
          source?: string | null
          stage?: string
          stage_changed_at?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          ai_draft_body?: string | null
          ai_draft_created_at?: string | null
          ai_drafted_through_at?: string | null
          ai_handling?: boolean
          ai_state?: string
          ai_taken_over_at?: string | null
          ai_taken_over_by?: string | null
          channel?: string
          clinic_id?: string | null
          converted_at?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          estimated_value_cents?: number | null
          external_id?: string | null
          external_source?: string | null
          full_name?: string
          marketing_consent_at?: string | null
          marketing_consent_source?: string | null
          furthest_stage?: string
          id?: string
          owner_team_member_id?: string | null
          patient_id?: string | null
          phone?: string | null
          photo_checked_at?: string | null
          photo_storage_path?: string | null
          reference?: string
          source?: string | null
          stage?: string
          stage_changed_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_ai_taken_over_by_fkey"
            columns: ["ai_taken_over_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_owner_team_member_id_fkey"
            columns: ["owner_team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      learn_articles: {
        Row: {
          account_id: string
          announced_at: string | null
          archived_at: string | null
          asset_paths: string[]
          body: string
          content: Json
          cover_path: string | null
          created_at: string
          created_by: string | null
          habits: string[]
          exercise_program_id: string | null
          id: string
          media_path: string | null
          minutes: number | null
          starter_key: string | null
          summary: string | null
          tags: string[]
          title: string
          translations: Json
          updated_at: string
          video_url: string | null
          visible_to_patients: boolean
        }
        Insert: {
          account_id: string
          announced_at?: string | null
          archived_at?: string | null
          asset_paths?: string[]
          body?: string
          content?: Json
          cover_path?: string | null
          created_at?: string
          created_by?: string | null
          habits?: string[]
          exercise_program_id?: string | null
          id?: string
          media_path?: string | null
          minutes?: number | null
          starter_key?: string | null
          summary?: string | null
          tags?: string[]
          title: string
          translations?: Json
          updated_at?: string
          video_url?: string | null
          visible_to_patients?: boolean
        }
        Update: {
          account_id?: string
          announced_at?: string | null
          archived_at?: string | null
          asset_paths?: string[]
          body?: string
          content?: Json
          cover_path?: string | null
          created_at?: string
          created_by?: string | null
          habits?: string[]
          exercise_program_id?: string | null
          id?: string
          media_path?: string | null
          minutes?: number | null
          starter_key?: string | null
          summary?: string | null
          tags?: string[]
          title?: string
          translations?: Json
          updated_at?: string
          video_url?: string | null
          visible_to_patients?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "learn_articles_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learn_articles_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learn_articles_exercise_program_id_fkey"
            columns: ["exercise_program_id"]
            isOneToOne: false
            referencedRelation: "exercise_programs"
            referencedColumns: ["id"]
          },
        ]
      }
      learn_sends: {
        Row: {
          account_id: string
          article_id: string
          channel: string | null
          id: string
          opened_at: string | null
          patient_id: string
          sent_at: string
          sent_by: string | null
          token: string
        }
        Insert: {
          account_id: string
          article_id: string
          channel?: string | null
          id?: string
          opened_at?: string | null
          patient_id: string
          sent_at?: string
          sent_by?: string | null
          token?: string
        }
        Update: {
          account_id?: string
          article_id?: string
          channel?: string | null
          id?: string
          opened_at?: string | null
          patient_id?: string
          sent_at?: string
          sent_by?: string | null
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "learn_sends_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learn_sends_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "learn_articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learn_sends_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learn_sends_sent_by_fkey"
            columns: ["sent_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      letter_templates: {
        Row: {
          account_id: string
          body: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          show_logo: boolean
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          show_logo?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          show_logo?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "letter_templates_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "letter_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "letter_templates_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_payments: {
        Row: {
          account_id: string
          amount_cents: number
          created_at: string
          id: string
          patient_membership_id: string
          period_start: string
          status: string
        }
        Insert: {
          account_id: string
          amount_cents?: number
          created_at?: string
          id?: string
          patient_membership_id: string
          period_start: string
          status?: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          created_at?: string
          id?: string
          patient_membership_id?: string
          period_start?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_payments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_payments_patient_membership_id_fkey"
            columns: ["patient_membership_id"]
            isOneToOne: false
            referencedRelation: "patient_memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          account_id: string
          billing_interval: string
          billing_interval_count: number
          created_at: string
          id: string
          name: string
          price_cents: number
          sort_order: number | null
        }
        Insert: {
          account_id: string
          billing_interval?: string
          billing_interval_count?: number
          created_at?: string
          id?: string
          name: string
          price_cents?: number
          sort_order?: number | null
        }
        Update: {
          account_id?: string
          billing_interval?: string
          billing_interval_count?: number
          created_at?: string
          id?: string
          name?: string
          price_cents?: number
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "memberships_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      modalities: {
        Row: {
          account_id: string
          created_at: string
          id: string
          is_active: boolean
          name: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "modalities_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      online_booking_discount_codes: {
        Row: {
          account_id: string
          active: boolean
          amount_off_cents: number | null
          code: string
          created_at: string
          expires_at: string | null
          id: string
          max_uses: number | null
          percent_off: number | null
          times_used: number
        }
        Insert: {
          account_id: string
          active?: boolean
          amount_off_cents?: number | null
          code: string
          created_at?: string
          expires_at?: string | null
          id?: string
          max_uses?: number | null
          percent_off?: number | null
          times_used?: number
        }
        Update: {
          account_id?: string
          active?: boolean
          amount_off_cents?: number | null
          code?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          max_uses?: number | null
          percent_off?: number | null
          times_used?: number
        }
        Relationships: [
          {
            foreignKeyName: "online_booking_discount_codes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      package_purchase_shares: {
        Row: {
          account_id: string
          created_at: string
          id: string
          package_purchase_id: string
          patient_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          package_purchase_id: string
          patient_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          package_purchase_id?: string
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "package_purchase_shares_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchase_shares_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: false
            referencedRelation: "package_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchase_shares_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "package_purchase_shares_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "package_purchase_shares_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchase_shares_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      package_purchases: {
        Row: {
          gifted_at: string | null
          gifted_by: string | null
          gift_reason: string | null
          account_id: string
          charged_at_purchase: boolean
          created_by: string | null
          expires_after_count: number | null
          expires_after_unit: string | null
          expires_at: string | null
          expires_from: string | null
          external_reference: string | null
          id: string
          installment_amounts: number[] | null
          installment_cents: number | null
          installments: number | null
          invoice_id: string | null
          is_closed: boolean
          owed_cents: number | null
          package_id: string | null
          package_name: string
          patient_id: string
          price_cents: number
          purchased_at: string
          sessions_total: number
          sessions_used: number
        }
        Insert: {
          gifted_at?: string | null
          gifted_by?: string | null
          gift_reason?: string | null
          account_id: string
          charged_at_purchase?: boolean
          created_by?: string | null
          expires_after_count?: number | null
          expires_after_unit?: string | null
          expires_at?: string | null
          expires_from?: string | null
          external_reference?: string | null
          id?: string
          installment_amounts?: number[] | null
          installment_cents?: number | null
          installments?: number | null
          invoice_id?: string | null
          is_closed?: boolean
          owed_cents?: number | null
          package_id?: string | null
          package_name: string
          patient_id: string
          price_cents?: number
          purchased_at?: string
          sessions_total: number
          sessions_used?: number
        }
        Update: {
          gifted_at?: string | null
          gifted_by?: string | null
          gift_reason?: string | null
          account_id?: string
          charged_at_purchase?: boolean
          created_by?: string | null
          expires_after_count?: number | null
          expires_after_unit?: string | null
          expires_at?: string | null
          expires_from?: string | null
          external_reference?: string | null
          id?: string
          installment_amounts?: number[] | null
          installment_cents?: number | null
          installments?: number | null
          invoice_id?: string | null
          is_closed?: boolean
          owed_cents?: number | null
          package_id?: string | null
          package_name?: string
          patient_id?: string
          price_cents?: number
          purchased_at?: string
          sessions_total?: number
          sessions_used?: number
        }
        Relationships: [
          {
            foreignKeyName: "package_purchases_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchases_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchases_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "packages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchases_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "package_purchases_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "package_purchases_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_purchases_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      package_sessions: {
        Row: {
          account_id: string
          amount_cents: number
          appointment_id: string | null
          created_at: string
          external_reference: string | null
          id: string
          package_purchase_id: string | null
          patient_id: string
          used_at: string
        }
        Insert: {
          account_id: string
          amount_cents: number
          appointment_id?: string | null
          created_at?: string
          external_reference?: string | null
          id?: string
          package_purchase_id?: string | null
          patient_id: string
          used_at: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          appointment_id?: string | null
          created_at?: string
          external_reference?: string | null
          id?: string
          package_purchase_id?: string | null
          patient_id?: string
          used_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "package_sessions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_sessions_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_sessions_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: false
            referencedRelation: "package_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_sessions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "package_sessions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "package_sessions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_sessions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      packages: {
        Row: {
          account_id: string
          created_at: string
          expires_after_count: number | null
          expires_after_unit: string | null
          expires_from: string
          expiry_since: string | null
          external_reference: string | null
          id: string
          installment_options: Json
          invoice_concept: string | null
          name: string
          position: number | null
          price_cents: number
          session_count: number
        }
        Insert: {
          account_id: string
          created_at?: string
          expires_after_count?: number | null
          expires_after_unit?: string | null
          expires_from?: string
          expiry_since?: string | null
          external_reference?: string | null
          id?: string
          installment_options?: Json
          invoice_concept?: string | null
          name: string
          position?: number | null
          price_cents?: number
          session_count: number
        }
        Update: {
          account_id?: string
          created_at?: string
          expires_after_count?: number | null
          expires_after_unit?: string | null
          expires_from?: string
          expiry_since?: string | null
          external_reference?: string | null
          id?: string
          installment_options?: Json
          invoice_concept?: string | null
          name?: string
          position?: number | null
          price_cents?: number
          session_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "packages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_access_log: {
        Row: {
          account_id: string
          actor_name: string | null
          created_at: string
          detail: Json | null
          id: string
          kind: string
          patient_id: string | null
          team_member_id: string | null
        }
        Insert: {
          account_id: string
          actor_name?: string | null
          created_at?: string
          detail?: Json | null
          id?: string
          kind: string
          patient_id?: string | null
          team_member_id?: string | null
        }
        Update: {
          account_id?: string
          actor_name?: string | null
          created_at?: string
          detail?: Json | null
          id?: string
          kind?: string
          patient_id?: string | null
          team_member_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_access_log_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_app_banners: {
        Row: {
          account_id: string
          body: string | null
          button_action: string | null
          button_label: string | null
          button_url: string | null
          created_at: string
          created_by: string | null
          ends_on: string | null
          id: string
          image_path: string | null
          reach_count: number | null
          removed_at: string | null
          shape: string
          title: string
        }
        Insert: {
          account_id: string
          body?: string | null
          button_action?: string | null
          button_label?: string | null
          button_url?: string | null
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          image_path?: string | null
          reach_count?: number | null
          removed_at?: string | null
          shape?: string
          title: string
        }
        Update: {
          account_id?: string
          body?: string | null
          button_action?: string | null
          button_label?: string | null
          button_url?: string | null
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          id?: string
          image_path?: string | null
          reach_count?: number | null
          removed_at?: string | null
          shape?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_app_banners_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_app_banners_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_app_messages: {
        Row: {
          account_id: string
          body: string
          created_at: string
          direction: string
          id: string
          patient_id: string
          sent_by_ai: boolean
          sent_by_patient_id: string | null
        }
        Insert: {
          account_id: string
          body: string
          created_at?: string
          direction: string
          id?: string
          patient_id: string
          sent_by_ai?: boolean
          sent_by_patient_id?: string | null
        }
        Update: {
          account_id?: string
          body?: string
          created_at?: string
          direction?: string
          id?: string
          patient_id?: string
          sent_by_ai?: boolean
          sent_by_patient_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_app_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_app_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_app_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_app_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_app_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      patient_care_stops: {
        Row: {
          account_id: string
          clinic_id: string | null
          id: string
          note: string | null
          patient_id: string
          practitioner_id: string | null
          reason_id: string | null
          recorded_at: string
          recorded_by: string | null
        }
        Insert: {
          account_id: string
          clinic_id?: string | null
          id?: string
          note?: string | null
          patient_id: string
          practitioner_id?: string | null
          reason_id?: string | null
          recorded_at?: string
          recorded_by?: string | null
        }
        Update: {
          account_id?: string
          clinic_id?: string | null
          id?: string
          note?: string | null
          patient_id?: string
          practitioner_id?: string | null
          reason_id?: string | null
          recorded_at?: string
          recorded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_care_stops_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_care_stops_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_care_stops_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_care_stops_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_care_stops_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_care_stops_reason_id_fkey"
            columns: ["reason_id"]
            isOneToOne: false
            referencedRelation: "care_stop_reasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_care_stops_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_attribute_values: {
        Row: {
          account_id: string
          attribute_id: string
          created_at: string
          id: string
          patient_id: string
          updated_at: string
          updated_by: string | null
          value: string
        }
        Insert: {
          account_id: string
          attribute_id: string
          created_at?: string
          id?: string
          patient_id: string
          updated_at?: string
          updated_by?: string | null
          value: string
        }
        Update: {
          account_id?: string
          attribute_id?: string
          created_at?: string
          id?: string
          patient_id?: string
          updated_at?: string
          updated_by?: string | null
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_attribute_values_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_attribute_values_attribute_id_fkey"
            columns: ["attribute_id"]
            isOneToOne: false
            referencedRelation: "patient_attributes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_attribute_values_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_attribute_values_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_attributes: {
        Row: {
          account_id: string
          archived_at: string | null
          created_at: string
          id: string
          key: string
          kind: string
          label: string
          options: string[]
          position: number
          section: string
          updated_at: string
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          created_at?: string
          id?: string
          key: string
          kind: string
          label: string
          options?: string[]
          position?: number
          section: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          created_at?: string
          id?: string
          key?: string
          kind?: string
          label?: string
          options?: string[]
          position?: number
          section?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_attributes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_contact_numbers: {
        Row: {
          account_id: string
          country_code: string
          created_at: string
          id: string
          is_whatsapp: boolean
          number: string
          patient_id: string
        }
        Insert: {
          account_id: string
          country_code?: string
          created_at?: string
          id?: string
          is_whatsapp?: boolean
          number: string
          patient_id: string
        }
        Update: {
          account_id?: string
          country_code?: string
          created_at?: string
          id?: string
          is_whatsapp?: boolean
          number?: string
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_contact_numbers_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_contact_numbers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_contact_numbers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_contact_numbers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_contact_numbers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      patient_doc_sends: {
        Row: {
          account_id: string
          automatic: boolean
          channel: string
          doc_id: string
          id: string
          recipient: string | null
          rule_id: string | null
          sent_at: string
          sent_by: string | null
        }
        Insert: {
          account_id: string
          automatic?: boolean
          channel: string
          doc_id: string
          id?: string
          recipient?: string | null
          rule_id?: string | null
          sent_at?: string
          sent_by?: string | null
        }
        Update: {
          account_id?: string
          automatic?: boolean
          channel?: string
          doc_id?: string
          id?: string
          recipient?: string | null
          rule_id?: string | null
          sent_at?: string
          sent_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_doc_sends_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_doc_sends_doc_id_fkey"
            columns: ["doc_id"]
            isOneToOne: false
            referencedRelation: "patient_docs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_doc_sends_doc_id_fkey"
            columns: ["doc_id"]
            isOneToOne: false
            referencedRelation: "sent_forms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_doc_sends_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_doc_sends_sent_by_fkey"
            columns: ["sent_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_docs: {
        Row: {
          account_id: string
          cancelled_at: string | null
          cancelled_by: string | null
          completed_at: string | null
          completed_ip: unknown
          created_at: string
          created_by: string | null
          external_reference: string | null
          fields: Json
          first_opened_at: string | null
          id: string
          language: string | null
          patient_id: string
          public_token: string
          started_at: string | null
          template_id: string | null
          title: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          completed_ip?: unknown
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          fields?: Json
          first_opened_at?: string | null
          id?: string
          language?: string | null
          patient_id: string
          public_token?: string
          started_at?: string | null
          template_id?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          cancelled_at?: string | null
          cancelled_by?: string | null
          completed_at?: string | null
          completed_ip?: unknown
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          fields?: Json
          first_opened_at?: string | null
          id?: string
          language?: string | null
          patient_id?: string
          public_token?: string
          started_at?: string | null
          template_id?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_docs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_docs_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "doc_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_files: {
        Row: {
          account_id: string
          appointment_id: string | null
          compressed_at: string | null
          created_at: string
          external_reference: string | null
          file_name: string
          file_type: string | null
          id: string
          is_xray: boolean
          patient_id: string
          patient_note: string | null
          resized_at: string | null
          size_bytes: number | null
          storage_path: string | null
          thumb_path: string | null
          uploaded_by: string | null
          visibility: string
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          compressed_at?: string | null
          created_at?: string
          external_reference?: string | null
          file_name: string
          file_type?: string | null
          id?: string
          is_xray?: boolean
          patient_id: string
          patient_note?: string | null
          resized_at?: string | null
          size_bytes?: number | null
          storage_path?: string | null
          thumb_path?: string | null
          uploaded_by?: string | null
          visibility?: string
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          compressed_at?: string | null
          created_at?: string
          external_reference?: string | null
          file_name?: string
          file_type?: string | null
          id?: string
          is_xray?: boolean
          patient_id?: string
          patient_note?: string | null
          resized_at?: string | null
          size_bytes?: number | null
          storage_path?: string | null
          thumb_path?: string | null
          uploaded_by?: string | null
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_files_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_files_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_files_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_files_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_files_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_files_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_letters: {
        Row: {
          account_id: string
          body: string
          clinic_id: string | null
          created_at: string
          created_by: string | null
          id: string
          patient_id: string
          show_logo: boolean
          template_id: string | null
          title: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          body?: string
          clinic_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          patient_id: string
          show_logo?: boolean
          template_id?: string | null
          title: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          body?: string
          clinic_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          patient_id?: string
          show_logo?: boolean
          template_id?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_letters_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_letters_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_letters_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_letters_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_letters_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "letter_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_letters_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_memberships: {
        Row: {
          billing_interval: string | null
          billing_interval_count: number | null
          account_id: string
          created_by: string | null
          id: string
          membership_id: string | null
          membership_name: string
          patient_id: string
          price_cents: number
          started_at: string
          status: string
        }
        Insert: {
          billing_interval?: string | null
          billing_interval_count?: number | null
          account_id: string
          created_by?: string | null
          id?: string
          membership_id?: string | null
          membership_name: string
          patient_id: string
          price_cents?: number
          started_at?: string
          status?: string
        }
        Update: {
          billing_interval?: string | null
          billing_interval_count?: number | null
          account_id?: string
          created_by?: string | null
          id?: string
          membership_id?: string | null
          membership_name?: string
          patient_id?: string
          price_cents?: number
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_memberships_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_memberships_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_memberships_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_memberships_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_memberships_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_memberships_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_memberships_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      patient_list_members: {
        Row: {
          account_id: string
          added_at: string
          added_by: string | null
          id: string
          list_id: string
          patient_id: string
          source: string
          source_detail: string | null
        }
        Insert: {
          account_id: string
          added_at?: string
          added_by?: string | null
          id?: string
          list_id: string
          patient_id: string
          source?: string
          source_detail?: string | null
        }
        Update: {
          account_id?: string
          added_at?: string
          added_by?: string | null
          id?: string
          list_id?: string
          patient_id?: string
          source?: string
          source_detail?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_list_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_list_members_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_list_members_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "patient_lists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_list_members_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_lists: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          shared: boolean
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          shared?: boolean
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          shared?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_lists_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_lists_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_managers: {
        Row: {
          access: string
          account_id: string
          basis: string
          created_at: string
          granted_by: string | null
          id: string
          manager_patient_id: string
          note: string | null
          patient_id: string
          updated_at: string
        }
        Insert: {
          access?: string
          account_id: string
          basis: string
          created_at?: string
          granted_by?: string | null
          id?: string
          manager_patient_id: string
          note?: string | null
          patient_id: string
          updated_at?: string
        }
        Update: {
          access?: string
          account_id?: string
          basis?: string
          created_at?: string
          granted_by?: string | null
          id?: string
          manager_patient_id?: string
          note?: string | null
          patient_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      patient_relations: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          id: string
          patient_id: string
          related_patient_id: string
          relation: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          patient_id: string
          related_patient_id: string
          relation: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          patient_id?: string
          related_patient_id?: string
          relation?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_relations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_relations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_relations_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_relations_related_patient_id_fkey"
            columns: ["related_patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_segment_members: {
        Row: {
          account_id: string
          entered_at: string
          id: string
          left_at: string | null
          patient_id: string
          segment_id: string
        }
        Insert: {
          account_id: string
          entered_at?: string
          id?: string
          left_at?: string | null
          patient_id: string
          segment_id: string
        }
        Update: {
          account_id?: string
          entered_at?: string
          id?: string
          left_at?: string | null
          patient_id?: string
          segment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_segment_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_segment_members_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_segment_members_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "patient_segments"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_segments: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          filters: Json
          id: string
          name: string
          shared: boolean
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          filters?: Json
          id?: string
          name: string
          shared?: boolean
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          filters?: Json
          id?: string
          name?: string
          shared?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_segments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_segments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_stripe_customers: {
        Row: {
          account_id: string
          created_at: string
          default_payment_method_id: string | null
          id: string
          patient_id: string
          stripe_customer_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          default_payment_method_id?: string | null
          id?: string
          patient_id: string
          stripe_customer_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          default_payment_method_id?: string | null
          id?: string
          patient_id?: string
          stripe_customer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_stripe_customers_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_stripe_customers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_stripe_customers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_stripe_customers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_stripe_customers_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      patient_push_broadcasts: {
        Row: {
          account_id: string
          body: string
          created_at: string
          delivered_count: number
          id: string
          patient_ids: string[] | null
          recipients_count: number
          sent_by: string | null
          title: string
        }
        Insert: {
          account_id: string
          body: string
          created_at?: string
          delivered_count?: number
          id?: string
          patient_ids?: string[] | null
          recipients_count?: number
          sent_by?: string | null
          title: string
        }
        Update: {
          account_id?: string
          body?: string
          created_at?: string
          delivered_count?: number
          id?: string
          patient_ids?: string[] | null
          recipients_count?: number
          sent_by?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_push_broadcasts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_push_broadcasts_sent_by_fkey"
            columns: ["sent_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_type_members: {
        Row: {
          account_id: string
          added_at: string
          added_by: string | null
          id: string
          patient_id: string
          type_id: string
        }
        Insert: {
          account_id: string
          added_at?: string
          added_by?: string | null
          id?: string
          patient_id: string
          type_id: string
        }
        Update: {
          account_id?: string
          added_at?: string
          added_by?: string | null
          id?: string
          patient_id?: string
          type_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_type_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_type_members_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_type_members_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_type_members_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_type_members_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_type_members_type_id_fkey"
            columns: ["type_id"]
            isOneToOne: false
            referencedRelation: "patient_types"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_types: {
        Row: {
          account_id: string
          archived_at: string | null
          color: string
          created_at: string
          created_by: string | null
          exercise_program_id: string | null
          exercise_schedule_id: string | null
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          account_id: string
          archived_at?: string | null
          color?: string
          created_at?: string
          created_by?: string | null
          exercise_program_id?: string | null
          exercise_schedule_id?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          archived_at?: string | null
          color?: string
          created_at?: string
          created_by?: string | null
          exercise_program_id?: string | null
          exercise_schedule_id?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_types_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_types_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_types_exercise_program_id_fkey"
            columns: ["exercise_program_id"]
            isOneToOne: false
            referencedRelation: "exercise_programs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_types_exercise_schedule_id_fkey"
            columns: ["exercise_schedule_id"]
            isOneToOne: false
            referencedRelation: "exercise_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      patients: {
        Row: {
          referral_code: string | null
          referral_rewarded_at: string | null
          account_id: string
          address: string | null
          anonymized_at: string | null
          appointment_reminder_hours_before: number | null
          balance_cents: number
          chief_complaint: string | null
          city: string | null
          clinic_id: string | null
          confirmation_channel: string
          country: string | null
          created_at: string
          date_of_birth: string | null
          default_practitioner_id: string | null
          default_practitioner_name: string | null
          diagnosis: string | null
          diagnosis_codes: string[]
          do_not_contact: boolean
          app_push_opted_out: boolean
          email: string | null
          emergency_contact: string | null
          external_reference: string | null
          extra_changes: number
          extra_changes_at: string | null
          first_name: string
          first_visit_deferred_at: string | null
          gender: string | null
          goals: string | null
          has_phone: boolean
          phone_search: string | null
          id: string
          invoice_email_enabled: boolean
          is_minor: boolean
          last_name: string | null
          marketing_channels: string[]
          national_id: string | null
          notes: string | null
          occupation: string | null
          photo_storage_path: string | null
          postal_code: string | null
          preferred_name: string | null
          preferred_language: string
          pregnancy_due_date: string | null
          pregnancy_multiples: number | null
          pregnancy_notes: string | null
          recall_priority: boolean
          recall_snoozed_until: string | null
          recall_dismissed_at: string | null
          recall_status: string
          red_flags: string | null
          referral_source: string | null
          sms_consent_at: string | null
          sms_consent_source: string | null
          referred_by_patient_id: string | null
          retention_kept_reason: string | null
          retention_kept_until: string | null
          reminder_channel: string
          search_name: string | null
          status: string
          sticky_note: string | null
          tags: string[]
          tutor_patient_id: string | null
          user_id: string | null
          yellow_flags: string | null
          invoice_reminders_paused: boolean
          bill_to_tutor: boolean
        }
        Insert: {
          referral_code?: string | null
          referral_rewarded_at?: string | null
          account_id: string
          address?: string | null
          anonymized_at?: string | null
          appointment_reminder_hours_before?: number | null
          balance_cents?: number
          chief_complaint?: string | null
          city?: string | null
          clinic_id?: string | null
          confirmation_channel?: string
          country?: string | null
          created_at?: string
          date_of_birth?: string | null
          default_practitioner_id?: string | null
          default_practitioner_name?: string | null
          diagnosis?: string | null
          diagnosis_codes?: string[]
          do_not_contact?: boolean
          app_push_opted_out?: boolean
          email?: string | null
          emergency_contact?: string | null
          external_reference?: string | null
          extra_changes?: number
          extra_changes_at?: string | null
          first_name: string
          first_visit_deferred_at?: string | null
          gender?: string | null
          goals?: string | null
          has_phone?: boolean
          phone_search?: string | null
          id?: string
          invoice_email_enabled?: boolean
          is_minor?: boolean
          last_name?: string | null
          marketing_channels?: string[]
          national_id?: string | null
          notes?: string | null
          occupation?: string | null
          photo_storage_path?: string | null
          postal_code?: string | null
          preferred_name?: string | null
          preferred_language?: string
          pregnancy_due_date?: string | null
          pregnancy_multiples?: number | null
          pregnancy_notes?: string | null
          recall_priority?: boolean
          recall_snoozed_until?: string | null
          recall_dismissed_at?: string | null
          recall_status?: string
          red_flags?: string | null
          referral_source?: string | null
          sms_consent_at?: string | null
          sms_consent_source?: string | null
          referred_by_patient_id?: string | null
          retention_kept_reason?: string | null
          retention_kept_until?: string | null
          reminder_channel?: string
          search_name?: string | null
          status?: string
          sticky_note?: string | null
          tags?: string[]
          tutor_patient_id?: string | null
          user_id?: string | null
          yellow_flags?: string | null
          invoice_reminders_paused?: boolean
          bill_to_tutor?: boolean
        }
        Update: {
          referral_code?: string | null
          referral_rewarded_at?: string | null
          account_id?: string
          address?: string | null
          anonymized_at?: string | null
          appointment_reminder_hours_before?: number | null
          balance_cents?: number
          chief_complaint?: string | null
          city?: string | null
          clinic_id?: string | null
          confirmation_channel?: string
          country?: string | null
          created_at?: string
          date_of_birth?: string | null
          default_practitioner_id?: string | null
          default_practitioner_name?: string | null
          diagnosis?: string | null
          diagnosis_codes?: string[]
          do_not_contact?: boolean
          app_push_opted_out?: boolean
          email?: string | null
          emergency_contact?: string | null
          external_reference?: string | null
          extra_changes?: number
          extra_changes_at?: string | null
          first_name?: string
          first_visit_deferred_at?: string | null
          gender?: string | null
          goals?: string | null
          has_phone?: boolean
          phone_search?: string | null
          id?: string
          invoice_email_enabled?: boolean
          is_minor?: boolean
          last_name?: string | null
          marketing_channels?: string[]
          national_id?: string | null
          notes?: string | null
          occupation?: string | null
          photo_storage_path?: string | null
          postal_code?: string | null
          preferred_name?: string | null
          preferred_language?: string
          pregnancy_due_date?: string | null
          pregnancy_multiples?: number | null
          pregnancy_notes?: string | null
          recall_priority?: boolean
          recall_snoozed_until?: string | null
          recall_dismissed_at?: string | null
          recall_status?: string
          red_flags?: string | null
          referral_source?: string | null
          sms_consent_at?: string | null
          sms_consent_source?: string | null
          referred_by_patient_id?: string | null
          retention_kept_reason?: string | null
          retention_kept_until?: string | null
          reminder_channel?: string
          search_name?: string | null
          status?: string
          sticky_note?: string | null
          tags?: string[]
          tutor_patient_id?: string | null
          user_id?: string | null
          yellow_flags?: string | null
          invoice_reminders_paused?: boolean
          bill_to_tutor?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "patients_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_default_practitioner_id_fkey"
            columns: ["default_practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_referred_by_patient_id_fkey"
            columns: ["referred_by_patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patients_referred_by_patient_id_fkey"
            columns: ["referred_by_patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patients_referred_by_patient_id_fkey"
            columns: ["referred_by_patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_referred_by_patient_id_fkey"
            columns: ["referred_by_patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patients_tutor_patient_id_fkey"
            columns: ["tutor_patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patients_tutor_patient_id_fkey"
            columns: ["tutor_patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patients_tutor_patient_id_fkey"
            columns: ["tutor_patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_tutor_patient_id_fkey"
            columns: ["tutor_patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      pay_plan_history: {
        Row: {
          account_id: string
          created_at: string
          plan: Json
          team_member_id: string
          until_month: string
        }
        Insert: {
          account_id: string
          created_at?: string
          plan: Json
          team_member_id: string
          until_month: string
        }
        Update: {
          account_id?: string
          created_at?: string
          plan?: Json
          team_member_id?: string
          until_month?: string
        }
        Relationships: [
          {
            foreignKeyName: "pay_plan_history_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pay_plan_history_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_own_claims: {
        Row: {
          account_id: string
          decided_at: string | null
          decided_by: string | null
          note: string | null
          patient_id: string
          requested_at: string
          requested_by: string | null
          status: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          decided_at?: string | null
          decided_by?: string | null
          note?: string | null
          patient_id: string
          requested_at?: string
          requested_by?: string | null
          status?: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          decided_at?: string | null
          decided_by?: string | null
          note?: string | null
          patient_id?: string
          requested_at?: string
          requested_by?: string | null
          status?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_own_claims_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_own_claims_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_own_claims_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: true
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_own_claims_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: true
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_own_claims_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: true
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_own_claims_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_own_claims_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_receipts: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          payment_id: string
          storage_path: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          payment_id: string
          storage_path: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          payment_id?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_receipts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_receipts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_receipts_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      month_closings: {
        Row: {
          account_id: string
          closed_at: string
          closed_by: string | null
          id: string
          month: string
          snapshot: Json
        }
        Insert: {
          account_id: string
          closed_at?: string
          closed_by?: string | null
          id?: string
          month: string
          snapshot: Json
        }
        Update: {
          account_id?: string
          closed_at?: string
          closed_by?: string | null
          id?: string
          month?: string
          snapshot?: Json
        }
        Relationships: [
          {
            foreignKeyName: "month_closings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "month_closings_closed_by_fkey"
            columns: ["closed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      month_accounts: {
        Row: {
          account_id: string
          fixed_costs_cents: number | null
          month: string
          set_aside_at: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          fixed_costs_cents?: number | null
          month: string
          set_aside_at?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          fixed_costs_cents?: number | null
          month?: string
          set_aside_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "month_accounts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      quarter_taxes: {
        Row: {
          account_id: string
          annual_reserve_cents: number | null
          paid_cents: number | null
          quarter: number
          updated_at: string
          year: number
        }
        Insert: {
          account_id: string
          annual_reserve_cents?: number | null
          paid_cents?: number | null
          quarter: number
          updated_at?: string
          year: number
        }
        Update: {
          account_id?: string
          annual_reserve_cents?: number | null
          paid_cents?: number | null
          quarter?: number
          updated_at?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "quarter_taxes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      pay_plans: {
        Row: {
          account_id: string
          base_cents: number
          new_patient_cents: number
          payments_pct: number
          sales_pct: number
          sessions_pct: number
          team_member_id: string
          tier_mode: string
          tiers: Json
          updated_at: string
          updated_by: string | null
          visit_cents: number
          irpf_pct: number | null
          own_brackets: Json
          own_pct: number | null
          session_brackets: Json
        }
        Insert: {
          account_id: string
          base_cents?: number
          new_patient_cents?: number
          payments_pct?: number
          sales_pct?: number
          sessions_pct?: number
          team_member_id: string
          tier_mode?: string
          tiers?: Json
          updated_at?: string
          updated_by?: string | null
          visit_cents?: number
          irpf_pct?: number | null
          own_brackets?: Json
          own_pct?: number | null
          session_brackets?: Json
        }
        Update: {
          account_id?: string
          base_cents?: number
          new_patient_cents?: number
          payments_pct?: number
          sales_pct?: number
          sessions_pct?: number
          team_member_id?: string
          tier_mode?: string
          tiers?: Json
          updated_at?: string
          updated_by?: string | null
          visit_cents?: number
          irpf_pct?: number | null
          own_brackets?: Json
          own_pct?: number | null
          session_brackets?: Json
        }
        Relationships: []
      }
      payment_methods: {
        Row: {
          account_id: string
          created_at: string
          id: string
          is_active: boolean
          is_system: boolean
          key: string
          name: string
          sort_order: number
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_system?: boolean
          key: string
          name: string
          sort_order?: number
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_system?: boolean
          key?: string
          name?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_schedules: {
        Row: {
          account_id: string
          adopted_membership: boolean
          created_at: string
          gocardless_mandate_id: string | null
          gocardless_subscription_id: string | null
          id: string
          installments_paid: number
          installments_total: number | null
          origin: string
          interval: string
          interval_count: number
          package_purchase_id: string | null
          patient_id: string
          patient_membership_id: string | null
          provider: string
          status: string
          stripe_subscription_id: string | null
          stripe_subscription_schedule_id: string | null
        }
        Insert: {
          account_id: string
          adopted_membership?: boolean
          created_at?: string
          gocardless_mandate_id?: string | null
          gocardless_subscription_id?: string | null
          id?: string
          installments_paid?: number
          installments_total?: number | null
          origin?: string
          interval?: string
          interval_count?: number
          package_purchase_id?: string | null
          patient_id: string
          patient_membership_id?: string | null
          provider?: string
          status?: string
          stripe_subscription_id?: string | null
          stripe_subscription_schedule_id?: string | null
        }
        Update: {
          account_id?: string
          adopted_membership?: boolean
          created_at?: string
          gocardless_mandate_id?: string | null
          gocardless_subscription_id?: string | null
          id?: string
          installments_paid?: number
          installments_total?: number | null
          origin?: string
          interval?: string
          interval_count?: number
          package_purchase_id?: string | null
          patient_id?: string
          patient_membership_id?: string | null
          provider?: string
          status?: string
          stripe_subscription_id?: string | null
          stripe_subscription_schedule_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_schedules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_schedules_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: false
            referencedRelation: "package_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "payment_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "payment_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_schedules_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "payment_schedules_patient_membership_id_fkey"
            columns: ["patient_membership_id"]
            isOneToOne: false
            referencedRelation: "patient_memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          account_id: string
          amount_cents: number
          created_by: string | null
          external_reference: string | null
          gocardless_payment_id: string | null
          gocardless_refund_id: string | null
          id: string
          invoice_id: string | null
          method: string
          package_purchase_id: string | null
          paid_at: string
          patient_id: string
          purpose: string | null
          stripe_payment_intent_id: string | null
          stripe_invoice_id: string | null
        }
        Insert: {
          account_id: string
          amount_cents: number
          created_by?: string | null
          external_reference?: string | null
          gocardless_payment_id?: string | null
          gocardless_refund_id?: string | null
          id?: string
          invoice_id?: string | null
          method?: string
          package_purchase_id?: string | null
          paid_at?: string
          patient_id: string
          purpose?: string | null
          stripe_payment_intent_id?: string | null
          stripe_invoice_id?: string | null
        }
        Update: {
          account_id?: string
          amount_cents?: number
          created_by?: string | null
          external_reference?: string | null
          gocardless_payment_id?: string | null
          gocardless_refund_id?: string | null
          id?: string
          invoice_id?: string | null
          method?: string
          package_purchase_id?: string | null
          paid_at?: string
          patient_id?: string
          purpose?: string | null
          stripe_payment_intent_id?: string | null
          stripe_invoice_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: false
            referencedRelation: "package_purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      photo_upload_tokens: {
        Row: {
          account_id: string
          created_at: string
          patient_id: string
          token: string
          used_at: string | null
        }
        Insert: {
          account_id: string
          created_at?: string
          patient_id: string
          token?: string
          used_at?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string
          patient_id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "photo_upload_tokens_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_upload_tokens_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "photo_upload_tokens_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "photo_upload_tokens_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_upload_tokens_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
      plans: {
        Row: {
          annual_price_cents: number
          created_at: string
          extra_clinic_price_cents: number | null
          extra_professional_price_cents: number | null
          stripe_extra_clinic_annual_price_id: string | null
          stripe_extra_clinic_monthly_price_id: string | null
          id: string
          included_clinics: number | null
          included_professionals: number | null
          included_storage_gb: number | null
          included_whatsapp_conversations: number | null
          monthly_price_cents: number
          name: string
          sort_order: number
          stripe_annual_price_id: string | null
          stripe_extra_professional_annual_price_id: string | null
          stripe_extra_professional_monthly_price_id: string | null
          stripe_monthly_price_id: string | null
        }
        Insert: {
          annual_price_cents: number
          created_at?: string
          extra_clinic_price_cents?: number | null
          extra_professional_price_cents?: number | null
          stripe_extra_clinic_annual_price_id?: string | null
          stripe_extra_clinic_monthly_price_id?: string | null
          id: string
          included_clinics?: number | null
          included_professionals?: number | null
          included_storage_gb?: number | null
          included_whatsapp_conversations?: number | null
          monthly_price_cents: number
          name: string
          sort_order: number
          stripe_annual_price_id?: string | null
          stripe_extra_professional_annual_price_id?: string | null
          stripe_extra_professional_monthly_price_id?: string | null
          stripe_monthly_price_id?: string | null
        }
        Update: {
          annual_price_cents?: number
          created_at?: string
          extra_clinic_price_cents?: number | null
          extra_professional_price_cents?: number | null
          stripe_extra_clinic_annual_price_id?: string | null
          stripe_extra_clinic_monthly_price_id?: string | null
          id?: string
          included_clinics?: number | null
          included_professionals?: number | null
          included_storage_gb?: number | null
          included_whatsapp_conversations?: number | null
          monthly_price_cents?: number
          name?: string
          sort_order?: number
          stripe_annual_price_id?: string | null
          stripe_extra_professional_annual_price_id?: string | null
          stripe_extra_professional_monthly_price_id?: string | null
          stripe_monthly_price_id?: string | null
        }
        Relationships: []
      }
      recall_assignments: {
        Row: {
          account_id: string
          assigned_at: string
          assigned_by: string | null
          id: string
          patient_id: string
          team_member_id: string | null
        }
        Insert: {
          account_id: string
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          patient_id: string
          team_member_id?: string | null
        }
        Update: {
          account_id?: string
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          patient_id?: string
          team_member_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recall_assignments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recall_assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recall_assignments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: true
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recall_assignments_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      receptionist_config: {
        Row: {
          account_id: string
          after_hours: boolean
          answer_during_hours: boolean
          ad_leads_only: boolean
          answers_patients: boolean
          bookable_appointment_type_ids: string[]
          clinic_ids: string[]
          booking_window_days: number
          created_at: string
          enabled: boolean
          escalation_rules: Json
          knowledge: Json
          knowledge_sheet: Json | null
          languages: string[]
          minimum_notice_minutes: number
          missed_call_text_back: boolean
          never_says: string
          persona_name: string
          qualification_questions: Json
          questions_first: boolean
          slots_per_reply: number
          tone: string
          updated_at: string
          monthly_reply_limit: number | null
          no_reply_phrases: string[]
          reactivation_appointment_type_id: string | null
        }
        Insert: {
          account_id: string
          after_hours?: boolean
          answer_during_hours?: boolean
          ad_leads_only?: boolean
          answers_patients?: boolean
          bookable_appointment_type_ids?: string[]
          clinic_ids?: string[]
          booking_window_days?: number
          created_at?: string
          enabled?: boolean
          escalation_rules?: Json
          knowledge?: Json
          knowledge_sheet?: Json | null
          languages?: string[]
          minimum_notice_minutes?: number
          missed_call_text_back?: boolean
          never_says?: string
          persona_name?: string
          qualification_questions?: Json
          questions_first?: boolean
          slots_per_reply?: number
          tone?: string
          updated_at?: string
          monthly_reply_limit?: number | null
          no_reply_phrases?: string[]
          reactivation_appointment_type_id?: string | null
        }
        Update: {
          account_id?: string
          after_hours?: boolean
          answer_during_hours?: boolean
          ad_leads_only?: boolean
          answers_patients?: boolean
          bookable_appointment_type_ids?: string[]
          clinic_ids?: string[]
          booking_window_days?: number
          created_at?: string
          enabled?: boolean
          escalation_rules?: Json
          knowledge?: Json
          knowledge_sheet?: Json | null
          languages?: string[]
          minimum_notice_minutes?: number
          missed_call_text_back?: boolean
          never_says?: string
          persona_name?: string
          qualification_questions?: Json
          questions_first?: boolean
          slots_per_reply?: number
          tone?: string
          updated_at?: string
          monthly_reply_limit?: number | null
          no_reply_phrases?: string[]
          reactivation_appointment_type_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "receptionist_config_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      receptionist_overage_charges: {
        Row: {
          account_id: string
          amount_cents: number
          blocks: number
          created_at: string
          month: string
          replies: number
          stripe_invoice_id: string | null
          stripe_invoice_item_id: string | null
        }
        Insert: {
          account_id: string
          amount_cents: number
          blocks: number
          created_at?: string
          month: string
          replies: number
          stripe_invoice_id?: string | null
          stripe_invoice_item_id?: string | null
        }
        Update: {
          account_id?: string
          amount_cents?: number
          blocks?: number
          created_at?: string
          month?: string
          replies?: number
          stripe_invoice_id?: string | null
          stripe_invoice_item_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "receptionist_overage_charges_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      receptionist_replies: {
        Row: {
          account_id: string
          conversation_key: string
          created_at: string
          delivery: string
          id: number
        }
        Insert: {
          account_id: string
          conversation_key: string
          created_at?: string
          delivery: string
          id?: never
        }
        Update: {
          account_id?: string
          conversation_key?: string
          created_at?: string
          delivery?: string
          id?: never
        }
        Relationships: [
          {
            foreignKeyName: "receptionist_replies_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_sources: {
        Row: {
          account_id: string
          created_at: string
          id: string
          is_patient_referral: boolean
          name: string
          sort_order: number | null
          status: string
          visibility: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          is_patient_referral?: boolean
          name: string
          sort_order?: number | null
          status?: string
          visibility?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          is_patient_referral?: boolean
          name?: string
          sort_order?: number | null
          status?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_sources_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      report_pages: {
        Row: {
          account_id: string
          blocks: Json
          created_at: string
          created_by: string | null
          id: string
          name: string
          settings: Json
          updated_at: string
          visibility: string
        }
        Insert: {
          account_id: string
          blocks?: Json
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          settings?: Json
          updated_at?: string
          visibility?: string
        }
        Update: {
          account_id?: string
          blocks?: Json
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          settings?: Json
          updated_at?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_pages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_pages_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      reschedule_reasons: {
        Row: {
          account_id: string
          created_at: string
          id: string
          name: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "reschedule_reasons_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      review_requests: {
        Row: {
          account_id: string
          appointment_id: string | null
          channel: string
          created_at: string
          id: string
          opened_at: string | null
          patient_id: string | null
          review_id: string | null
          sent_at: string
          token: string
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          channel?: string
          created_at?: string
          id?: string
          opened_at?: string | null
          patient_id?: string | null
          review_id?: string | null
          sent_at?: string
          token: string
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          channel?: string
          created_at?: string
          id?: string
          opened_at?: string | null
          patient_id?: string | null
          review_id?: string | null
          sent_at?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_requests_review_id_fkey"
            columns: ["review_id"]
            isOneToOne: false
            referencedRelation: "reviews"
            referencedColumns: ["id"]
          },
        ]
      }
      reviews: {
        Row: {
          account_id: string
          author_name: string
          body: string | null
          clinic_id: string | null
          created_at: string
          draft_body: string | null
          draft_created_at: string | null
          external_id: string | null
          id: string
          platform: string
          posted_at: string
          rating: number
          replied_at: string | null
          reply_body: string | null
          reply_by_team_member_id: string | null
          reply_was_ai_drafted: boolean
          updated_at: string
        }
        Insert: {
          account_id: string
          author_name: string
          body?: string | null
          clinic_id?: string | null
          created_at?: string
          draft_body?: string | null
          draft_created_at?: string | null
          external_id?: string | null
          id?: string
          platform: string
          posted_at: string
          rating: number
          replied_at?: string | null
          reply_body?: string | null
          reply_by_team_member_id?: string | null
          reply_was_ai_drafted?: boolean
          updated_at?: string
        }
        Update: {
          account_id?: string
          author_name?: string
          body?: string | null
          clinic_id?: string | null
          created_at?: string
          draft_body?: string | null
          draft_created_at?: string | null
          external_id?: string | null
          id?: string
          platform?: string
          posted_at?: string
          rating?: number
          replied_at?: string | null
          reply_body?: string | null
          reply_by_team_member_id?: string | null
          reply_was_ai_drafted?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reviews_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      satisfaction_surveys: {
        Row: {
          account_id: string
          answered_at: string | null
          appointment_id: string
          comment: string | null
          id: string
          resolved_at: string | null
          resolved_by: string | null
          review_offered_at: string | null
          rule_id: string | null
          score: number | null
          sent_at: string
          token: string
        }
        Insert: {
          account_id: string
          answered_at?: string | null
          appointment_id: string
          comment?: string | null
          id?: string
          resolved_at?: string | null
          resolved_by?: string | null
          review_offered_at?: string | null
          rule_id?: string | null
          score?: number | null
          sent_at?: string
          token: string
        }
        Update: {
          account_id?: string
          answered_at?: string | null
          appointment_id?: string
          comment?: string | null
          id?: string
          resolved_at?: string | null
          resolved_by?: string | null
          review_offered_at?: string | null
          rule_id?: string | null
          score?: number | null
          sent_at?: string
          token?: string
        }
        Relationships: []
      }
      saved_replies: {
        Row: {
          account_id: string
          body: string
          created_at: string
          created_by: string | null
          id: string
          title: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          body?: string
          created_at?: string
          created_by?: string | null
          id?: string
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "saved_replies_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_replies_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_replies_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      posture_assessments: {
        Row: {
          account_id: string
          appointment_id: string | null
          created_at: string
          height_cm: number
          id: string
          kind: string
          metrics: Json
          notes: string | null
          patient_id: string
          scale_left_kg: number | null
          scale_right_kg: number | null
          shared_with_patient: boolean
          taken_at: string
          taken_by: string | null
          views: Json
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          created_at?: string
          height_cm: number
          id?: string
          kind?: string
          metrics?: Json
          notes?: string | null
          patient_id: string
          scale_left_kg?: number | null
          scale_right_kg?: number | null
          shared_with_patient?: boolean
          taken_at?: string
          taken_by?: string | null
          views?: Json
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          created_at?: string
          height_cm?: number
          id?: string
          kind?: string
          metrics?: Json
          notes?: string | null
          patient_id?: string
          scale_left_kg?: number | null
          scale_right_kg?: number | null
          shared_with_patient?: boolean
          taken_at?: string
          taken_by?: string | null
          views?: Json
        }
        Relationships: [
          {
            foreignKeyName: "posture_assessments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_assessments_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_assessments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_assessments_taken_by_fkey"
            columns: ["taken_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      blind_spot_tests: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          distance_cm: number
          id: string
          left_area: number | null
          left_eye: Json
          note: string | null
          patient_id: string
          phase: string
          points_per_eye: number
          px_per_mm: number
          right_area: number | null
          right_eye: Json
          session_id: string
          tested_at: string
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          distance_cm: number
          id?: string
          left_area?: number | null
          left_eye: Json
          note?: string | null
          patient_id: string
          phase?: string
          points_per_eye: number
          px_per_mm: number
          right_area?: number | null
          right_eye: Json
          session_id?: string
          tested_at?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          distance_cm?: number
          id?: string
          left_area?: number | null
          left_eye?: Json
          note?: string | null
          patient_id?: string
          phase?: string
          points_per_eye?: number
          px_per_mm?: number
          right_area?: number | null
          right_eye?: Json
          session_id?: string
          tested_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blind_spot_tests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blind_spot_tests_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blind_spot_tests_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      posture_comparisons: {
        Row: {
          account_id: string
          after_assessment_id: string
          before_assessment_id: string
          created_at: string
          created_by: string | null
          id: string
          note: string | null
          patient_id: string
          shared_with_patient: boolean
          updated_at: string
        }
        Insert: {
          account_id: string
          after_assessment_id: string
          before_assessment_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          patient_id: string
          shared_with_patient?: boolean
          updated_at?: string
        }
        Update: {
          account_id?: string
          after_assessment_id?: string
          before_assessment_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          patient_id?: string
          shared_with_patient?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "posture_comparisons_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_comparisons_after_assessment_id_fkey"
            columns: ["after_assessment_id"]
            isOneToOne: false
            referencedRelation: "posture_assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_comparisons_before_assessment_id_fkey"
            columns: ["before_assessment_id"]
            isOneToOne: false
            referencedRelation: "posture_assessments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_comparisons_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posture_comparisons_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "posture_comparisons_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "posture_comparisons_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      product_stock_movements: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          delta: number
          id: string
          invoice_id: string | null
          kind: string
          product_id: string
          reason: string | null
          supplier: string | null
          unit_cost_cents: number | null
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          delta: number
          id?: string
          invoice_id?: string | null
          kind: string
          product_id: string
          reason?: string | null
          supplier?: string | null
          unit_cost_cents?: number | null
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          delta?: number
          id?: string
          invoice_id?: string | null
          kind?: string
          product_id?: string
          reason?: string | null
          supplier?: string | null
          unit_cost_cents?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_stock_movements_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_stock_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_stock_movements_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "services_products"
            referencedColumns: ["id"]
          },
        ]
      }
      services_products: {
        Row: {
          account_id: string
          cost_cents: number | null
          created_at: string
          external_reference: string | null
          id: string
          kind: string
          min_stock: number | null
          name: string
          price_cents: number
          stock_units: number | null
          tax_rate: number
        }
        Insert: {
          account_id: string
          cost_cents?: number | null
          created_at?: string
          external_reference?: string | null
          id?: string
          kind?: string
          min_stock?: number | null
          name: string
          price_cents?: number
          stock_units?: number | null
          tax_rate?: number
        }
        Update: {
          account_id?: string
          cost_cents?: number | null
          created_at?: string
          external_reference?: string | null
          id?: string
          kind?: string
          min_stock?: number | null
          name?: string
          price_cents?: number
          stock_units?: number | null
          tax_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "services_products_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_days: {
        Row: {
          account_id: string
          day: string
          like_weekday: string | null
          ranges: Json
          team_member_id: string
          updated_at: string
        }
        Insert: {
          account_id: string
          day: string
          like_weekday?: string | null
          ranges?: Json
          team_member_id: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          day?: string
          like_weekday?: string | null
          ranges?: Json
          team_member_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_days_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_days_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_charges: {
        Row: {
          account_id: string
          charged_at: string | null
          created_at: string
          fee_cents: number
          month: string
          sent: number
          sent_cents: number
          stripe_fee_item_id: string | null
          stripe_invoice_id: string | null
          stripe_sent_item_id: string | null
        }
        Insert: {
          account_id: string
          charged_at?: string | null
          created_at?: string
          fee_cents: number
          month: string
          sent: number
          sent_cents: number
          stripe_fee_item_id?: string | null
          stripe_invoice_id?: string | null
          stripe_sent_item_id?: string | null
        }
        Update: {
          account_id?: string
          charged_at?: string | null
          created_at?: string
          fee_cents?: number
          month?: string
          sent?: number
          sent_cents?: number
          stripe_fee_item_id?: string | null
          stripe_invoice_id?: string | null
          stripe_sent_item_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sms_charges_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_connections: {
        Row: {
          account_id: string
          created_at: string
          phone_number: string
          status: string
        }
        Insert: {
          account_id: string
          created_at?: string
          phone_number: string
          status?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          phone_number?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_connections_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_opt_outs: {
        Row: {
          account_id: string
          opted_out_at: string
          phone_number: string
          source: string
        }
        Insert: {
          account_id: string
          opted_out_at?: string
          phone_number: string
          source?: string
        }
        Update: {
          account_id?: string
          opted_out_at?: string
          phone_number?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_opt_outs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_absences: {
        Row: {
          account_id: string
          block_ids: string[]
          decided_at: string | null
          decided_by: string | null
          ends_on: string
          half_day: boolean
          id: string
          kind: string
          note: string | null
          requested_at: string
          starts_on: string
          status: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          block_ids?: string[]
          decided_at?: string | null
          decided_by?: string | null
          ends_on: string
          half_day?: boolean
          id?: string
          kind: string
          note?: string | null
          requested_at?: string
          starts_on: string
          status?: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          block_ids?: string[]
          decided_at?: string | null
          decided_by?: string | null
          ends_on?: string
          half_day?: boolean
          id?: string
          kind?: string
          note?: string | null
          requested_at?: string
          starts_on?: string
          status?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_absences_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_absences_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_absences_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_contracts: {
        Row: {
          account_id: string
          convenio: string | null
          created_at: string
          created_by: string | null
          employment_type: string
          ends_on: string | null
          id: string
          job_title: string | null
          modality: string | null
          starts_on: string | null
          team_member_id: string
          weekly_hours: number | null
        }
        Insert: {
          account_id: string
          convenio?: string | null
          created_at?: string
          created_by?: string | null
          employment_type: string
          ends_on?: string | null
          id?: string
          job_title?: string | null
          modality?: string | null
          starts_on?: string | null
          team_member_id: string
          weekly_hours?: number | null
        }
        Update: {
          account_id?: string
          convenio?: string | null
          created_at?: string
          created_by?: string | null
          employment_type?: string
          ends_on?: string | null
          id?: string
          job_title?: string | null
          modality?: string | null
          starts_on?: string | null
          team_member_id?: string
          weekly_hours?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_contracts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_contracts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_contracts_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_documents: {
        Row: {
          account_id: string
          category: string
          content_type: string | null
          file_name: string
          first_viewed_at: string | null
          id: string
          period: string | null
          size_bytes: number | null
          storage_path: string
          team_member_id: string
          title: string | null
          uploaded_at: string
          uploaded_by: string | null
        }
        Insert: {
          account_id: string
          category: string
          content_type?: string | null
          file_name: string
          first_viewed_at?: string | null
          id?: string
          period?: string | null
          size_bytes?: number | null
          storage_path: string
          team_member_id: string
          title?: string | null
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          account_id?: string
          category?: string
          content_type?: string | null
          file_name?: string
          first_viewed_at?: string | null
          id?: string
          period?: string | null
          size_bytes?: number | null
          storage_path?: string
          team_member_id?: string
          title?: string | null
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_documents_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_documents_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_leave_allowances: {
        Row: {
          account_id: string
          days_per_year: number
          team_member_id: string
        }
        Insert: {
          account_id: string
          days_per_year?: number
          team_member_id: string
        }
        Update: {
          account_id?: string
          days_per_year?: number
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_leave_allowances_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_leave_allowances_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_monthly_costs: {
        Row: {
          account_id: string
          cost_cents: number
          month: string
          team_member_id: string
          updated_at: string
        }
        Insert: {
          account_id: string
          cost_cents: number
          month: string
          team_member_id: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          cost_cents?: number
          month?: string
          team_member_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_monthly_costs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_monthly_costs_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_notices: {
        Row: {
          account_id: string
          appointment_id: string | null
          created_at: string
          data: Json
          id: string
          kind: string
          patient_id: string | null
          read_at: string | null
          task_id: string | null
          team_member_id: string
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          created_at?: string
          data?: Json
          id?: string
          kind: string
          patient_id?: string | null
          read_at?: string | null
          task_id?: string | null
          team_member_id: string
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          created_at?: string
          data?: Json
          id?: string
          kind?: string
          patient_id?: string | null
          read_at?: string | null
          task_id?: string | null
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_notices_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_notices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "staff_notices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "staff_notices_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_notices_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_push_preferences: {
        Row: {
          account_id: string
          changes: boolean
          check_in: boolean
          inbox: boolean
          morning_summary: boolean
          online_bookings: boolean
          patient_actions: boolean
          recall_assignments: boolean
          quiet_hours: boolean
          summary_sent_on: string | null
          weekly_digest: boolean
          digest_sent_week: string | null
          team_member_id: string
          updated_at: string
        }
        Insert: {
          account_id: string
          changes?: boolean
          check_in?: boolean
          inbox?: boolean
          morning_summary?: boolean
          online_bookings?: boolean
          patient_actions?: boolean
          recall_assignments?: boolean
          quiet_hours?: boolean
          summary_sent_on?: string | null
          weekly_digest?: boolean
          digest_sent_week?: string | null
          team_member_id: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          changes?: boolean
          check_in?: boolean
          inbox?: boolean
          morning_summary?: boolean
          online_bookings?: boolean
          patient_actions?: boolean
          recall_assignments?: boolean
          quiet_hours?: boolean
          summary_sent_on?: string | null
          weekly_digest?: boolean
          digest_sent_week?: string | null
          team_member_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_push_preferences_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_push_preferences_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: true
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_tasks: {
        Row: {
          account_id: string
          appointment_id: string | null
          conversation_key: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          done_at: string | null
          done_by: string | null
          due_at: string | null
          id: string
          kind: string | null
          lead_id: string | null
          patient_id: string | null
          receptionist_handover: boolean
          reminded_at: string | null
          role_id: string | null
          rule_id: string | null
          run_id: string | null
          snoozed_until: string | null
          team_member_id: string | null
          title: string
          own_patient_claim: boolean
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          conversation_key?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          done_at?: string | null
          done_by?: string | null
          due_at?: string | null
          id?: string
          kind?: string | null
          lead_id?: string | null
          patient_id?: string | null
          receptionist_handover?: boolean
          reminded_at?: string | null
          role_id?: string | null
          rule_id?: string | null
          run_id?: string | null
          snoozed_until?: string | null
          team_member_id?: string | null
          title: string
          own_patient_claim?: boolean
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          conversation_key?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          done_at?: string | null
          done_by?: string | null
          due_at?: string | null
          id?: string
          kind?: string | null
          lead_id?: string | null
          patient_id?: string | null
          receptionist_handover?: boolean
          reminded_at?: string | null
          role_id?: string | null
          rule_id?: string | null
          run_id?: string | null
          snoozed_until?: string | null
          team_member_id?: string | null
          title?: string
          own_patient_claim?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "staff_tasks_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_done_by_fkey"
            columns: ["done_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "staff_tasks_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "staff_tasks_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "account_roles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "automation_sequence_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_tasks_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_membership_prices: {
        Row: {
          account_id: string
          created_at: string
          membership_id: string
          stripe_price_id: string
          stripe_product_id: string | null
        }
        Insert: {
          account_id: string
          created_at?: string
          membership_id: string
          stripe_price_id: string
          stripe_product_id?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string
          membership_id?: string
          stripe_price_id?: string
          stripe_product_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_membership_prices_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_membership_prices_membership_id_fkey"
            columns: ["membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_payment_events: {
        Row: {
          account_id: string
          amount_cents: number
          created_at: string
          id: string
          payment_schedule_id: string
          period_start: string
          status: string
          stripe_invoice_id: string | null
          stripe_payment_intent_id: string | null
        }
        Insert: {
          account_id: string
          amount_cents: number
          created_at?: string
          id?: string
          payment_schedule_id: string
          period_start: string
          status: string
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
        }
        Update: {
          account_id?: string
          amount_cents?: number
          created_at?: string
          id?: string
          payment_schedule_id?: string
          period_start?: string
          status?: string
          stripe_invoice_id?: string | null
          stripe_payment_intent_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stripe_payment_events_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_payment_events_payment_schedule_id_fkey"
            columns: ["payment_schedule_id"]
            isOneToOne: false
            referencedRelation: "payment_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          account_id: string
          billing_interval: string
          comped: boolean
          created_at: string
          extra_clinics: number
          limits_waived_on_plan: string | null
          plan_chosen_at: string | null
          extra_professionals: number
          growth_addon: boolean
          verifactu_locations: number
          verifactu_fee_attempted_at: string | null
          id: string
          plan_id: string
          receptionist_addon: boolean
          blind_spot_addon: boolean
          branding_addon: boolean
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          trial_ends_at: string | null
          trial_notices_sent: string[]
          updated_at: string
        }
        Insert: {
          account_id: string
          billing_interval?: string
          comped?: boolean
          created_at?: string
          extra_clinics?: number
          limits_waived_on_plan?: string | null
          plan_chosen_at?: string | null
          extra_professionals?: number
          growth_addon?: boolean
          verifactu_locations?: number
          verifactu_fee_attempted_at?: string | null
          id?: string
          plan_id: string
          receptionist_addon?: boolean
          blind_spot_addon?: boolean
          branding_addon?: boolean
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          trial_ends_at?: string | null
          trial_notices_sent?: string[]
          updated_at?: string
        }
        Update: {
          account_id?: string
          billing_interval?: string
          comped?: boolean
          created_at?: string
          extra_clinics?: number
          limits_waived_on_plan?: string | null
          plan_chosen_at?: string | null
          extra_professionals?: number
          growth_addon?: boolean
          verifactu_locations?: number
          verifactu_fee_attempted_at?: string | null
          id?: string
          plan_id?: string
          receptionist_addon?: boolean
          blind_spot_addon?: boolean
          branding_addon?: boolean
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          trial_ends_at?: string | null
          trial_notices_sent?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      support_conversations: {
        Row: {
          account_id: string
          admin_unread: boolean
          clinic_unread: boolean
          created_at: string
          id: string
          last_message_at: string
          opened_by_team_member_id: string | null
          status: string
          subject: string
        }
        Insert: {
          account_id: string
          admin_unread?: boolean
          clinic_unread?: boolean
          created_at?: string
          id?: string
          last_message_at?: string
          opened_by_team_member_id?: string | null
          status?: string
          subject: string
        }
        Update: {
          account_id?: string
          admin_unread?: boolean
          clinic_unread?: boolean
          created_at?: string
          id?: string
          last_message_at?: string
          opened_by_team_member_id?: string | null
          status?: string
          subject?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_conversations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_conversations_opened_by_team_member_id_fkey"
            columns: ["opened_by_team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      support_platform: {
        Row: {
          account_id: string
          singleton: boolean
        }
        Insert: {
          account_id: string
          singleton?: boolean
        }
        Update: {
          account_id?: string
          singleton?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "support_platform_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      support_messages: {
        Row: {
          account_id: string
          author_email: string | null
          author_name: string | null
          author_team_member_id: string | null
          body: string
          conversation_id: string
          created_at: string
          direction: string
          id: string
          image_path: string | null
        }
        Insert: {
          account_id: string
          author_email?: string | null
          author_name?: string | null
          author_team_member_id?: string | null
          body: string
          conversation_id: string
          created_at?: string
          direction: string
          id?: string
          image_path?: string | null
        }
        Update: {
          account_id?: string
          author_email?: string | null
          author_name?: string | null
          author_team_member_id?: string | null
          body?: string
          conversation_id?: string
          created_at?: string
          direction?: string
          id?: string
          image_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_messages_author_team_member_id_fkey"
            columns: ["author_team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "support_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      team_member_clinics: {
        Row: {
          business_hours: Json | null
          clinic_id: string
          team_member_id: string
        }
        Insert: {
          business_hours?: Json | null
          clinic_id: string
          team_member_id: string
        }
        Update: {
          business_hours?: Json | null
          clinic_id?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_member_clinics_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_member_clinics_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      team_message_reads: {
        Row: {
          account_id: string
          last_read_at: string
          team_member_id: string
          thread_key: string
        }
        Insert: {
          account_id: string
          last_read_at?: string
          team_member_id: string
          thread_key: string
        }
        Update: {
          account_id?: string
          last_read_at?: string
          team_member_id?: string
          thread_key?: string
        }
        Relationships: []
      }
      team_messages: {
        Row: {
          account_id: string
          acknowledged_at: string | null
          acknowledged_by: string | null
          body: string
          clinic_id: string | null
          created_at: string
          id: string
          kind: string
          recipient_id: string | null
          room_id: string | null
          sender_id: string
        }
        Insert: {
          account_id: string
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          body: string
          clinic_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          recipient_id?: string | null
          room_id?: string | null
          sender_id: string
        }
        Update: {
          account_id?: string
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          body?: string
          clinic_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          recipient_id?: string | null
          room_id?: string | null
          sender_id?: string
        }
        Relationships: []
      }
      team_members: {
        Row: {
          account_id: string
          appointments_at_once: number | null
          business_hours: Json | null
          color: string
          created_at: string
          credentials: string | null
          dashboard_layout: Json
          deleted_at: string | null
          first_visit_overlap_minutes: number
          full_name: string
          id: string
          is_owner: boolean
          is_practitioner: boolean
          language_preference: string
          npi: string | null
          online_booking_enabled: boolean
          photo_storage_path: string | null
          role: string
          role_id: string | null
          theme_preference: string
          user_id: string
        }
        Insert: {
          account_id: string
          appointments_at_once?: number | null
          business_hours?: Json | null
          color?: string
          created_at?: string
          credentials?: string | null
          dashboard_layout?: Json
          deleted_at?: string | null
          first_visit_overlap_minutes?: number
          full_name: string
          id?: string
          is_owner?: boolean
          is_practitioner?: boolean
          language_preference?: string
          npi?: string | null
          online_booking_enabled?: boolean
          photo_storage_path?: string | null
          role?: string
          role_id?: string | null
          theme_preference?: string
          user_id: string
        }
        Update: {
          account_id?: string
          appointments_at_once?: number | null
          business_hours?: Json | null
          color?: string
          created_at?: string
          credentials?: string | null
          dashboard_layout?: Json
          deleted_at?: string | null
          first_visit_overlap_minutes?: number
          full_name?: string
          id?: string
          is_owner?: boolean
          is_practitioner?: boolean
          language_preference?: string
          npi?: string | null
          online_booking_enabled?: boolean
          photo_storage_path?: string | null
          role?: string
          role_id?: string | null
          theme_preference?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_members_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "account_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      video_visits: {
        Row: {
          account_id: string
          appointment_id: string
          created_at: string
          ended_at: string | null
          join_code: string
          patient_joined_at: string | null
          room_name: string | null
          started_at: string | null
        }
        Insert: {
          account_id: string
          appointment_id: string
          created_at?: string
          ended_at?: string | null
          join_code: string
          patient_joined_at?: string | null
          room_name?: string | null
          started_at?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string
          created_at?: string
          ended_at?: string | null
          join_code?: string
          patient_joined_at?: string | null
          room_name?: string | null
          started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "video_visits_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "video_visits_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: true
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
        ]
      }
      visit_listings: {
        Row: {
          account_id: string
          appointment_id: string
          created_at: string
          id: string
          listings: Json
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          appointment_id: string
          created_at?: string
          id?: string
          listings?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string
          created_at?: string
          id?: string
          listings?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      visit_pain_scores: {
        Row: {
          account_id: string
          appointment_id: string
          created_at: string
          id: string
          patient_score: number | null
          patient_scored_at: string | null
          practitioner_id: string | null
          practitioner_score: number | null
          practitioner_scored_at: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          appointment_id: string
          created_at?: string
          id?: string
          patient_score?: number | null
          patient_scored_at?: string | null
          practitioner_id?: string | null
          practitioner_score?: number | null
          practitioner_scored_at?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          appointment_id?: string
          created_at?: string
          id?: string
          patient_score?: number | null
          patient_scored_at?: string | null
          practitioner_id?: string | null
          practitioner_score?: number | null
          practitioner_scored_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      visit_range_of_motion: {
        Row: {
          account_id: string
          appointment_id: string
          created_at: string
          id: string
          painful: string[]
          ranges: Json
          region: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_id: string
          appointment_id: string
          created_at?: string
          id?: string
          painful?: string[]
          ranges?: Json
          region?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string
          created_at?: string
          id?: string
          painful?: string[]
          ranges?: Json
          region?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      time_clock_exemptions: {
        Row: {
          account_id: string
          created_at: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_clock_exemptions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_clock_exemptions_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      time_clock_reminders: {
        Row: {
          account_id: string
          sent_at: string
          team_member_id: string
          work_date: string
        }
        Insert: {
          account_id: string
          sent_at?: string
          team_member_id: string
          work_date: string
        }
        Update: {
          account_id?: string
          sent_at?: string
          team_member_id?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_clock_reminders_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_clock_reminders_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      time_corrections: {
        Row: {
          account_id: string
          at: string
          decided_at: string | null
          decided_by: string | null
          id: string
          kind: string
          proposed_by: string | null
          reason: string
          replaces_entry_id: string | null
          requested_at: string
          status: string
          team_member_id: string
          work_date: string
        }
        Insert: {
          account_id: string
          at: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          kind: string
          proposed_by?: string | null
          reason: string
          replaces_entry_id?: string | null
          requested_at?: string
          status?: string
          team_member_id: string
          work_date: string
        }
        Update: {
          account_id?: string
          at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          kind?: string
          proposed_by?: string | null
          reason?: string
          replaces_entry_id?: string | null
          requested_at?: string
          status?: string
          team_member_id?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_corrections_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_corrections_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_corrections_proposed_by_fkey"
            columns: ["proposed_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_corrections_replaces_entry_id_fkey"
            columns: ["replaces_entry_id"]
            isOneToOne: false
            referencedRelation: "time_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_corrections_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      time_entries: {
        Row: {
          account_id: string
          at: string
          correction_id: string | null
          created_at: string
          id: string
          kind: string
          source: string
          superseded_by: string | null
          team_member_id: string
          work_date: string
        }
        Insert: {
          account_id: string
          at?: string
          correction_id?: string | null
          created_at?: string
          id?: string
          kind: string
          source?: string
          superseded_by?: string | null
          team_member_id: string
          work_date: string
        }
        Update: {
          account_id?: string
          at?: string
          correction_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          source?: string
          superseded_by?: string | null
          team_member_id?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_correction_id_fkey"
            columns: ["correction_id"]
            isOneToOne: false
            referencedRelation: "time_corrections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "time_corrections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      visit_notes: {
        Row: {
          account_id: string
          appointment_id: string
          body: string
          created_at: string
          created_by: string | null
          external_reference: string | null
          fields: Json | null
          id: string
          template_id: string | null
          template_name: string | null
        }
        Insert: {
          account_id: string
          appointment_id: string
          body: string
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          fields?: Json | null
          id?: string
          template_id?: string | null
          template_name?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string
          body?: string
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          fields?: Json | null
          id?: string
          template_id?: string | null
          template_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "visit_notes_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "note_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visit_notes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visit_notes_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visit_notes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      waitlist_entries: {
        Row: {
          source: string | null
          class_session_id: string | null
          account_id: string
          appointment_type_id: string | null
          booked_appointment_id: string | null
          claim_token: string | null
          clinic_id: string
          created_at: string
          created_by: string | null
          id: string
          offer_expires_at: string | null
          notes: string | null
          offered_appointment_type_id: string | null
          offered_at: string | null
          offered_ends_at: string | null
          offered_practitioner_id: string | null
          offered_room_id: string | null
          offered_starts_at: string | null
          patient_id: string
          practitioner_id: string | null
          preferred_time_from: string | null
          preferred_time_to: string | null
          status: string
          offered_to_all: boolean
        }
        Insert: {
          source?: string | null
          class_session_id?: string | null
          account_id: string
          appointment_type_id?: string | null
          booked_appointment_id?: string | null
          claim_token?: string | null
          clinic_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          offer_expires_at?: string | null
          notes?: string | null
          offered_appointment_type_id?: string | null
          offered_at?: string | null
          offered_ends_at?: string | null
          offered_practitioner_id?: string | null
          offered_room_id?: string | null
          offered_starts_at?: string | null
          patient_id: string
          practitioner_id?: string | null
          preferred_time_from?: string | null
          preferred_time_to?: string | null
          status?: string
          offered_to_all?: boolean
        }
        Update: {
          source?: string | null
          class_session_id?: string | null
          account_id?: string
          appointment_type_id?: string | null
          booked_appointment_id?: string | null
          claim_token?: string | null
          clinic_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          offer_expires_at?: string | null
          notes?: string | null
          offered_appointment_type_id?: string | null
          offered_at?: string | null
          offered_ends_at?: string | null
          offered_practitioner_id?: string | null
          offered_room_id?: string | null
          offered_starts_at?: string | null
          patient_id?: string
          practitioner_id?: string | null
          preferred_time_from?: string | null
          preferred_time_to?: string | null
          status?: string
          offered_to_all?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_appointment_type_id_fkey"
            columns: ["appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_booked_appointment_id_fkey"
            columns: ["booked_appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_offered_appointment_type_id_fkey"
            columns: ["offered_appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_offered_practitioner_id_fkey"
            columns: ["offered_practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_offered_room_id_fkey"
            columns: ["offered_room_id"]
            isOneToOne: false
            referencedRelation: "calendar_resources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "waitlist_entries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "waitlist_entries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "waitlist_entries_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_passes: {
        Row: {
          account_id: string
          auth_token: string
          created_at: string
          google_synced_at: string | null
          package_purchase_id: string
          pushed_at: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          auth_token?: string
          created_at?: string
          google_synced_at?: string | null
          package_purchase_id: string
          pushed_at?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          auth_token?: string
          created_at?: string
          google_synced_at?: string | null
          package_purchase_id?: string
          pushed_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_passes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_passes_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: true
            referencedRelation: "package_purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_registrations: {
        Row: {
          created_at: string
          device_library_id: string
          package_purchase_id: string
          push_token: string
        }
        Insert: {
          created_at?: string
          device_library_id: string
          package_purchase_id: string
          push_token: string
        }
        Update: {
          created_at?: string
          device_library_id?: string
          package_purchase_id?: string
          push_token?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_registrations_package_purchase_id_fkey"
            columns: ["package_purchase_id"]
            isOneToOne: false
            referencedRelation: "wallet_passes"
            referencedColumns: ["package_purchase_id"]
          },
        ]
      }
      webhook_deliveries: {
        Row: {
          account_id: string
          created_at: string
          event_type: string
          id: string
          payload: Json
          request_id: number | null
          webhook_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          event_type: string
          id?: string
          payload: Json
          request_id?: number | null
          webhook_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          event_type?: string
          id?: string
          payload?: Json
          request_id?: number | null
          webhook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_deliveries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_deliveries_webhook_id_fkey"
            columns: ["webhook_id"]
            isOneToOne: false
            referencedRelation: "webhooks"
            referencedColumns: ["id"]
          },
        ]
      }
      webhooks: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          enabled: boolean
          events: string[]
          id: string
          secret: string
          url: string
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          events?: string[]
          id?: string
          secret?: string
          url: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          events?: string[]
          id?: string
          secret?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhooks_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhooks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_app_secrets: {
        Row: {
          account_id: string
          app_secret: string
          created_at: string
          updated_at: string
        }
        Insert: {
          account_id: string
          app_secret: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          app_secret?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_app_secrets_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_calendar_links: {
        Row: {
          account_id: string
          appointment_id: string | null
          appointment_type_id: string | null
          clinic_id: string | null
          created_at: string
          expires_at: string
          id: string
          kind: string
          language: string
          patient_id: string
          practitioner_id: string | null
          sent_to_patient_id: string
          source: string
          status: string
          told_at: string | null
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          appointment_type_id?: string | null
          clinic_id?: string | null
          created_at?: string
          expires_at: string
          id?: string
          kind: string
          language?: string
          patient_id: string
          practitioner_id?: string | null
          sent_to_patient_id: string
          source: string
          status?: string
          told_at?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          appointment_type_id?: string | null
          clinic_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          kind?: string
          language?: string
          patient_id?: string
          practitioner_id?: string | null
          sent_to_patient_id?: string
          source?: string
          status?: string
          told_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_calendar_links_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_calendar_links_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_calendar_links_appointment_type_id_fkey"
            columns: ["appointment_type_id"]
            isOneToOne: false
            referencedRelation: "appointment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_calendar_links_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_calendar_links_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_calendar_links_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_calendar_links_sent_to_patient_id_fkey"
            columns: ["sent_to_patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_conversation_archives: {
        Row: {
          account_id: string
          archived_at: string
          conversation_key: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          archived_at?: string
          conversation_key: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          archived_at?: string
          conversation_key?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_conversation_archives_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_conversation_archives_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_conversation_labels: {
        Row: {
          account_id: string
          conversation_key: string
          created_at: string
          label_id: string
          team_member_id: string
        }
        Insert: {
          account_id: string
          conversation_key: string
          created_at?: string
          label_id: string
          team_member_id: string
        }
        Update: {
          account_id?: string
          conversation_key?: string
          created_at?: string
          label_id?: string
          team_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_conversation_labels_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_conversation_labels_label_id_fkey"
            columns: ["label_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_labels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_conversation_labels_team_member_id_fkey"
            columns: ["team_member_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_conversation_reads: {
        Row: {
          account_id: string
          conversation_key: string
          last_read_at: string
        }
        Insert: {
          account_id: string
          conversation_key: string
          last_read_at?: string
        }
        Update: {
          account_id?: string
          conversation_key?: string
          last_read_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_conversation_reads_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_disconnections: {
        Row: {
          account_id: string
          detail: Json
          detected_at: string
          event: string
          id: string
          initiated_by: string | null
          notified_at: string | null
          phone_number_id: string
          reason: string | null
          resolved_at: string | null
        }
        Insert: {
          account_id: string
          detail?: Json
          detected_at?: string
          event: string
          id?: string
          initiated_by?: string | null
          notified_at?: string | null
          phone_number_id: string
          reason?: string | null
          resolved_at?: string | null
        }
        Update: {
          account_id?: string
          detail?: Json
          detected_at?: string
          event?: string
          id?: string
          initiated_by?: string | null
          notified_at?: string | null
          phone_number_id?: string
          reason?: string | null
          resolved_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_disconnections_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_labels: {
        Row: {
          account_id: string
          color: string
          created_at: string
          created_by: string | null
          id: string
          name: string
        }
        Insert: {
          account_id: string
          color?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
        }
        Update: {
          account_id?: string
          color?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_labels_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_labels_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_messages: {
        Row: {
          account_id: string
          appointment_id: string | null
          body_preview: string | null
          channel: string
          clinic_reaction: string | null
          contact_reaction: string | null
          created_at: string
          direction: string
          external_contact_id: string | null
          error_code: string | null
          error_message: string | null
          id: string
          lead_id: string | null
          rule_id: string | null
          sent_at: string | null
          automation_action_id: string | null
          media_filename: string | null
          media_mime_type: string | null
          media_storage_path: string | null
          media_type: string | null
          patient_id: string | null
          phone_number: string | null
          purpose: string | null
          reply_to_wamid: string | null
          status: string
          template_name: string | null
          updated_at: string
          wamid: string | null
          sent_by_ai: boolean
          sms_segments: number | null
          origin: string | null
        }
        Insert: {
          account_id: string
          appointment_id?: string | null
          body_preview?: string | null
          channel?: string
          clinic_reaction?: string | null
          contact_reaction?: string | null
          created_at?: string
          direction?: string
          external_contact_id?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          lead_id?: string | null
          rule_id?: string | null
          sent_at?: string | null
          automation_action_id?: string | null
          media_filename?: string | null
          media_mime_type?: string | null
          media_storage_path?: string | null
          media_type?: string | null
          patient_id?: string | null
          phone_number?: string | null
          purpose?: string | null
          reply_to_wamid?: string | null
          status?: string
          template_name?: string | null
          updated_at?: string
          wamid?: string | null
          sent_by_ai?: boolean
          sms_segments?: number | null
          origin?: string | null
        }
        Update: {
          account_id?: string
          appointment_id?: string | null
          body_preview?: string | null
          channel?: string
          clinic_reaction?: string | null
          contact_reaction?: string | null
          created_at?: string
          direction?: string
          external_contact_id?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          lead_id?: string | null
          rule_id?: string | null
          sent_at?: string | null
          automation_action_id?: string | null
          media_filename?: string | null
          media_mime_type?: string | null
          media_storage_path?: string | null
          media_type?: string | null
          patient_id?: string | null
          phone_number?: string | null
          purpose?: string | null
          reply_to_wamid?: string | null
          status?: string
          template_name?: string | null
          updated_at?: string
          wamid?: string | null
          sent_by_ai?: boolean
          sms_segments?: number | null
          origin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "care_plan_continuity_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "whatsapp_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "whatsapp_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "recall_candidates"
            referencedColumns: ["patient_id"]
          },
        ]
      }
    }
    Views: {
      inbox_conversations: {
        Row: {
          account_id: string | null
          assigned_to: string | null
          conversation_key: string | null
          external_contact_id: string | null
          first_name: string | null
          last_activity_at: string | null
          waiting_since: string | null
          last_at: string | null
          last_body: string | null
          last_channel: string | null
          last_direction: string | null
          last_inbound_at: string | null
          last_media_type: string | null
          last_name: string | null
          last_status: string | null
          last_template_name: string | null
          my_archived: boolean | null
          my_follow_up: boolean | null
          my_label_ids: string[] | null
          my_last_read_at: string | null
          my_snoozed_until: string | null
          my_sort_at: string | null
          patient_id: string | null
          phone_number: string | null
          search_name: string | null
          unread_for_me: boolean | null
        }
        Relationships: []
      }
      exercise_adherence_alerts: {
        Row: {
          account_id: string | null
          active_exercises: number | null
          days_without: number | null
          default_practitioner_id: string | null
          first_name: string | null
          last_done_on: string | null
          last_name: string | null
          patient_id: string | null
          preferred_language: string | null
        }
        Relationships: []
      }
      communications_log: {
        Row: {
          account_id: string | null
          channel: string | null
          contact_name: string | null
          id: string | null
          kind: string | null
          lead_id: string | null
          patient_id: string | null
          preview: string | null
          recipient: string | null
          sent_at: string | null
          status: string | null
        }
        Relationships: []
      }
      care_plan_continuity_alerts: {
        Row: {
          account_id: string | null
          care_plan_id: string | null
          care_plan_name: string | null
          clinic_id: string | null
          completed_in_plan: number | null
          days_overdue: number | null
          default_practitioner_id: string | null
          due_date: string | null
          email: string | null
          first_name: string | null
          frequency_unit: string | null
          frequency_value: number | null
          last_appointment_at: string | null
          last_name: string | null
          patient_id: string | null
          preferred_language: string | null
          total_visits: number | null
          visits_per_period: number | null
          visits_remaining: number | null
        }
        Relationships: [
          {
            foreignKeyName: "patients_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_default_practitioner_id_fkey"
            columns: ["default_practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      package_share_edges: {
        Row: {
          a: string | null
          account_id: string | null
          b: string | null
        }
        Relationships: []
      }
      patient_live_balances: {
        Row: {
          account_id: string | null
          balance_cents: number | null
          outstanding_cents: number | null
          patient_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patients_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      recall_candidates: {
        Row: {
          account_id: string | null
          assigned_to: string | null
          balance_cents: number | null
          clinic_id: string | null
          days_since_last_appointment: number | null
          default_practitioner_id: string | null
          email: string | null
          first_name: string | null
          first_visit_deferred_at: string | null
          last_appointment_at: string | null
          last_name: string | null
          last_no_show_at: string | null
          patient_id: string | null
          preferred_language: string | null
          recall_priority: boolean | null
          search_name: string | null
          tags: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "patients_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patients_default_practitioner_id_fkey"
            columns: ["default_practitioner_id"]
            isOneToOne: false
            referencedRelation: "team_members"
            referencedColumns: ["id"]
          },
        ]
      }
      recall_parked: {
        Row: {
          account_id: string | null
          clinic_id: string | null
          days_since_last_appointment: number | null
          default_practitioner_id: string | null
          first_name: string | null
          last_appointment_at: string | null
          last_name: string | null
          parked_as: string | null
          patient_id: string | null
          recall_dismissed_at: string | null
          recall_snoozed_until: string | null
          search_name: string | null
        }
        Relationships: []
      }
      sent_forms: {
        Row: {
          account_id: string | null
          channel: string | null
          id: string | null
          language: string | null
          patient_id: string | null
          patient_name: string | null
          public_token: string | null
          recipient: string | null
          sent_at: string | null
          status: string | null
          template_id: string | null
          title: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_docs_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "exercise_adherence_alerts"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patient_live_balances"
            referencedColumns: ["patient_id"]
          },
          {
            foreignKeyName: "patient_docs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_docs_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "doc_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      shared_bono_draws: {
        Row: {
          account_id: string | null
          amount_cents: number | null
          created_at: string | null
          invoice_id: string | null
          invoice_number: string | null
          owner_patient_id: string | null
          package_name: string | null
          patient_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      allow_patient_change: { Args: { p_patient_id: string }; Returns: Json }
      get_my_change_allowance: { Args: { p_patient_id?: string }; Returns: Json }
      get_patient_change_allowance: {
        Args: { p_patient_id: string }
        Returns: Json
      }
      mark_public_patient_doc_opened: {
        Args: { p_token: string }
        Returns: undefined
      }
      my_assigned_recalls: { Args: { p_account_id: string }; Returns: number }
      my_bell: { Args: { p_account_id: string }; Returns: Json }
      oauth_authorization_for_consent: {
        Args: { p_authorization_id: string }
        Returns: {
          client_id: string
          client_name: string
          status: string
          user_id: string
        }[]
      }
      deposit_due_at: {
        Args: { p_booked_at: string; p_hours: number; p_starts_at: string }
        Returns: string
      }
      patient_change_state: {
        Args: { p_patient_id: string }
        Returns: {
          changed_today: boolean
          max_changes: number
          used: number
        }[]
      }
      reassign_staff_task: {
        Args: {
          p_role_id?: string
          p_task_id: string
          p_team_member_id?: string
        }
        Returns: undefined
      }
      release_unpaid_appointment: {
        Args: { p_appointment_id: string }
        Returns: boolean
      }
      request_appointment_deposit: {
        Args: { p_appointment_id: string }
        Returns: Json
      }
      ai_usage_summary: {
        Args: { p_since: string }
        Returns: Json
      }
      appointment_slot_taken: {
        Args: {
          p_appointment_type_id: string
          p_ends_at: string
          p_except_id?: string
          p_practitioner_id: string
          p_starts_at: string
        }
        Returns: boolean
      }
      claim_bulk_email: {
        Args: { p_account_id: string; p_resend_limit: number | null; p_brevo_limit: number | null; p_reserve: number }
        Returns: string
      }
      release_bulk_email: { Args: { p_account_id: string }; Returns: undefined }
      record_email_sent: { Args: { p_provider: string; p_kind: string }; Returns: undefined }
      observe_resend_daily_usage: { Args: { p_used: number }; Returns: undefined }
      mark_email_provider_exhausted: { Args: { p_provider: string }; Returns: undefined }
      email_budget_day: { Args: never; Returns: string }
      my_pain_trend: { Args: { p_patient_id?: string }; Returns: { first_score: number | null; latest_score: number | null; latest_on: string | null }[] }
      open_library_article: { Args: { p_article_id: string; p_patient_id?: string }; Returns: string }
      mark_staff_document_viewed: {
        Args: { p_document_id: string }
        Returns: undefined
      }
      sent_forms_counts: {
        Args: {
          p_from: string
          p_search?: string
          p_template_id?: string
          p_to: string
        }
        Returns: {
          status: string
          total: number
        }[]
      }
      storage_orphan_report: {
        Args: { p_account_id: string }
        Returns: {
          bucket: string
          objects: number
          bytes: number
          orphan_objects: number | null
          orphan_bytes: number | null
          rule: string
        }[]
      }
      platform_supabase_usage: {
        Args: never
        Returns: Json
      }
      change_invoice_line_price: {
        Args: {
          p_line_id: string
          p_price_cents: number
          p_reason?: string
        }
        Returns: Json
      }
      charge_visit_to_third_party: {
        Args: {
          p_appointment_id: string
          p_list_price_cents?: number
          p_patient_cents: number
          p_patient_third_party_id?: string
          p_third_party_cents: number
          p_third_party_id: string
        }
        Returns: Json
      }
      record_third_party_payment: {
        Args: {
          p_allocations: Json
          p_amount_cents: number
          p_method: string
          p_notes: string
          p_received_on: string
          p_reference: string
          p_third_party_id: string
        }
        Returns: string
      }
      remove_third_party_charge: {
        Args: { p_charge_id: string }
        Returns: undefined
      }
      acknowledge_team_alert: {
        Args: { p_message_id: string }
        Returns: undefined
      }
      account_has_blind_spot: {
        Args: { p_account_id: string }
        Returns: boolean
      }
      account_patient_tags: {
        Args: { p_account_id: string }
        Returns: { tag: string; patient_count: number }[]
      }
      rewrite_patient_tags: {
        Args: { p_account_id: string; p_tags: string[]; p_into?: string | null }
        Returns: number
      }
      anonymize_patient: {
        Args: { p_patient_id: string }
        Returns: Json
      }
      inbox_task_role_id: { Args: { p_account_id: string }; Returns: string }
      keep_patient_record: {
        Args: { p_patient_id: string; p_reason: string; p_until: string }
        Returns: undefined
      }
      retention_review: {
        Args: { p_account_id: string }
        Returns: {
          facturas: number
          files: number
          first_name: string
          kept_reason: string
          kept_until: string
          last_activity: string
          last_name: string
          notes: number
          patient_id: string
        }[]
      }
      save_patient_exercise_schedule: {
        Args: {
          p_account_id: string
          p_counts_from: string
          p_id: string | null
          p_name: string
          p_patient_id: string
          p_schedule_id: string | null
          p_steps: Json
        }
        Returns: Json
      }
      apply_patient_exercise_schedule: {
        Args: { p_id: string }
        Returns: string[]
      }
      patient_exercise_overview: {
        Args: { p_patient_ids: string[] }
        Returns: {
          active_count: number
          done_days: string[]
          exercise_names: string[]
          has_app: boolean
          last_visit: string
          patient_id: string
          schedule_name: string
          type_ids: string[]
        }[]
      }
      patient_exercise_overview_stats: {
        Args: { p_clinic_id: string; p_filters: Json }
        Returns: Json
      }
      patient_first_visits: {
        Args: never
        Returns: { first_visit_at: string; patient_id: string }[]
      }
      patient_exercise_schedule_visits: {
        Args: { p_id: string }
        Returns: number
      }
      apply_due_exercise_schedules: {
        Args: never
        Returns: {
          added: string[]
          patient_schedule_id: string
        }[]
      }
      save_exercise_program: {
        Args: {
          p_account_id: string
          p_description: string | null
          p_items: Json
          p_name: string
          p_program_id: string | null
        }
        Returns: string
      }
      delete_account_role: {
        Args: { p_move_to_role_id?: string; p_role_id: string }
        Returns: number
      }
      link_my_invited_appointments: {
        Args: { p_limit?: number }
        Returns: Json
      }
      link_inbox_conversation: {
        Args: { p_phone_number: string; p_patient_id: string }
        Returns: number
      }
      record_whatsapp_status: {
        Args: { p_account_id: string; p_wamid: string; p_status: string; p_error_code: string | null; p_error_message: string | null }
        Returns: string
      }
      record_receptionist_reply: {
        Args: { p_account_id: string; p_conversation_key: string; p_delivery: string }
        Returns: undefined
      }
      receptionist_replies_this_month: {
        Args: { p_account_id: string }
        Returns: number
      }
      receptionist_replies_in_month: {
        Args: { p_month: string }
        Returns: { account_id: string; replies: number }[]
      }
      clinic_location_allowance: {
        Args: { target_account_id: string }
        Returns: number
      }
      accept_invite: {
        Args: { p_token: string }
        Returns: {
          account_id: string
        }[]
      }
      account_usage: {
        Args: { target_account_id: string }
        Returns: {
          storage_bytes: number
          whatsapp_conversations_mtd: number
        }[]
      }
      audit_actor: {
        Args: { p_account_id: string }
        Returns: Record<string, unknown>
      }
      audit_archives_needing_scrub: {
        Args: { p_limit?: number }
        Returns: {
          account_id: string
          anonymized_patient_ids: string[]
          id: string
          path: string
        }[]
      }
      audit_logs_archive_batch: {
        Args: { p_kind: string; p_limit?: number }
        Returns: Json
      }
      audit_logs_archive_commit: {
        Args: {
          p_account_id: string
          p_ids: string[]
          p_kind: string
          p_path: string
        }
        Returns: string
      }
      audit_diff: {
        Args: { p_ignore: string[]; p_new: Json; p_old: Json }
        Returns: Json
      }
      audit_is_secret: { Args: { p_column: string }; Returns: boolean }
      audit_patient_name: {
        Args: { p_account_id: string; p_patient_id: string }
        Returns: string
      }
      audit_redact: { Args: { p_row: Json }; Returns: Json }
      audit_require_owner: {
        Args: { p_account_id: string }
        Returns: undefined
      }
      get_audit_log: {
        Args: {
          p_account_id: string
          p_before?: string
          p_entity_types?: string[]
          p_limit?: number
          p_patient_id?: string
          p_team_member_id?: string
        }
        Returns: {
          action: string
          actor: string
          actor_detail: string
          actor_name: string
          changes: Json
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          patient_id: string
          patient_name: string
          snapshot: Json
          summary: string
          team_member_id: string
        }[]
      }
      get_auth_events: {
        Args: {
          p_account_id: string
          p_before?: string
          p_limit?: number
          p_team_member_id?: string
        }
        Returns: {
          actor_name: string
          created_at: string
          event: string
          id: string
          ip: string
          team_member_id: string
          user_agent: string
        }[]
      }
      get_online_booking_min_notice: {
        Args: { p_clinic_id: string }
        Returns: number
      }
      get_booking_widget_credit: {
        Args: { p_slug: string }
        Returns: boolean
      }
      get_patient_access_log: {
        Args: {
          p_account_id: string
          p_before?: string
          p_limit?: number
          p_patient_id?: string
          p_team_member_id?: string
        }
        Returns: {
          actor_name: string
          created_at: string
          detail: Json
          id: string
          kind: string
          patient_id: string
          patient_name: string
          team_member_id: string
        }[]
      }
      log_patient_access: {
        Args: {
          p_account_id: string
          p_detail?: Json
          p_kind: string
          p_patient_id?: string
        }
        Returns: undefined
      }
      record_auth_event: {
        Args: {
          p_event: string
          p_ip?: unknown
          p_user_agent?: string
          p_user_id: string
        }
        Returns: undefined
      }
      record_review_request_opened: {
        Args: { p_token: string }
        Returns: undefined
      }
      can_read_patient_attribute: {
        Args: { p_attribute_id: string }
        Returns: boolean
      }
      bulk_patient_ids: {
        Args: { p_clinic_id: string; p_filters: Json; p_patient_ids: string[] }
        Returns: string[]
      }
      bulk_update_patients: {
        Args: { p_account_id: string; p_changes: Json; p_clinic_id: string; p_filters: Json; p_patient_ids: string[] }
        Returns: Json
      }
      can_access_patient: {
        Args: { target_account_id: string; target_patient_id: string }
        Returns: boolean
      }
      claim_patient_profile: {
        Args: { p_account_slug?: string }
        Returns: {
          patient_id: string
        }[]
      }
      consume_api_rate_limit: {
        Args: { p_limit: number; p_token_id: string; p_window_seconds: number }
        Returns: {
          allowed: boolean
          remaining: number
          reset_at: string
        }[]
      }
      create_account_with_owner:
        | {
            Args: { p_account_name: string; p_clinic_name: string }
            Returns: {
              account_id: string
              clinic_id: string
            }[]
          }
        | {
            Args: {
              p_account_name: string
              p_clinic_name: string
              p_owner_name?: string
              p_referred_by_slug?: string
              p_default_phone_country?: string
              p_owner_is_practitioner?: boolean
              p_clinic_country?: string
              p_owner_phone?: string
              p_clinic_timezone?: string
            }
            Returns: {
              account_id: string
              clinic_id: string
            }[]
          }
      convert_tag_to_patient_type: {
        Args: { p_account_id: string; p_tag: string }
        Returns: string
      }
      create_patient: {
        Args: { p_attributes?: Json; p_patient: Json; p_phone?: Json }
        Returns: string
      }
      create_patient_booking: {
        Args: {
          p_appointment_type_id: string
          p_clinic_id: string
          p_note: string
          p_patient_id?: string
          p_starts_at: string
          p_team_member_id: string
        }
        Returns: Json
      }
      create_public_booking: {
        Args: {
          p_account_slug: string
          p_appointment_type_id: string
          p_clinic_id: string
          p_country_code?: string
          p_discount_code?: string
          p_email: string
          p_first_name: string
          p_last_name: string
          p_note: string
          p_phone: string
          p_starts_at: string
          p_team_member_id: string
        }
        Returns: Json
      }
      current_care_stops: {
        Args: { p_patient_ids: string[] }
        Returns: Database["public"]["Tables"]["patient_care_stops"]["Row"][]
      }
      current_team_member_id: {
        Args: { target_account_id: string }
        Returns: string
      }
      generate_unique_account_slug: {
        Args: { base_name: string }
        Returns: string
      }
      get_appointment_type_clinics: {
        Args: { p_type_ids: string[] }
        Returns: {
          appointment_type_id: string
          clinic_ids: string[]
        }[]
      }
      get_appointment_type_booking_windows: {
        Args: { p_type_ids: string[] }
        Returns: {
          appointment_type_id: string
          online_booking_windows: Json
        }[]
      }
      get_appointment_type_slots_per_day: {
        Args: { p_type_ids: string[] }
        Returns: {
          appointment_type_id: string
          online_slots_per_day: number
        }[]
      }
      get_appointment_type_translations: {
        Args: { p_type_ids: string[] }
        Returns: {
          appointment_type_id: string
          online_translations: Json
        }[]
      }
      get_booking_blocked_times: {
        Args: { p_clinic_id: string; p_from: string; p_to: string }
        Returns: {
          ends_at: string
          practitioner_id: string
          starts_at: string
        }[]
      }
      get_booking_busy_times: {
        Args: {
          p_clinic_id: string
          p_from: string
          p_team_member_id: string
          p_to: string
        }
        Returns: {
          ends_at: string
          starts_at: string
        }[]
      }
      get_booking_busy_times_for_type: {
        Args: {
          p_appointment_type_id: string
          p_clinic_id: string
          p_from: string
          p_team_member_id: string
          p_to: string
        }
        Returns: {
          ends_at: string
          joinable: boolean
          starts_at: string
          tail_minutes: number
        }[]
      }
      get_my_bootstrap: { Args: never; Returns: Json }
      get_open_room_calendar: {
        Args: { p_clinic_id: string; p_from: string; p_to: string }
        Returns: {
          appointment_type_id: string
          busy_ids: string[]
          ends_at: string
          free_ids: string[]
          places: number
          starts_at: string
          taken: number
        }[]
      }
      get_open_room_times: {
        Args: {
          p_appointment_type_id: string
          p_clinic_id: string
          p_from: string
          p_moving_id?: string
          p_team_member_id?: string
          p_to: string
        }
        Returns: {
          ends_at: string
          starts_at: string
        }[]
      }
      get_open_room_types: {
        Args: { p_clinic_ids: string[] }
        Returns: {
          appointment_type_id: string
          clinic_id: string
          patient_may_choose: boolean
        }[]
      }
      get_my_open_invite: {
        Args: never
        Returns: {
          account_name: string
          role_name: string
          token: string
        }[]
      }
      get_my_two_factor_gate: { Args: never; Returns: string }
      inbox_lead_activity: {
        Args: { p_account_id: string }
        Returns: {
          last_activity_at: string
          waiting_since: string | null
          lead_id: string
        }[]
      }
      inbox_unread_count: { Args: never; Returns: number }
      inbox_unread_message_counts: {
        Args: { p_account_id: string; p_keys: string[] }
        Returns: {
          conversation_key: string
          unread: number
        }[]
      }
      inbox_counts: {
        Args: { p_view: string; p_team_member_id: string }
        Returns: { all_count: number; mine: number; unassigned: number; unread: number }[]
      }
      inbox_growth_account_ids: { Args: never; Returns: string[] }
      support_inbox_contacts: {
        Args: { p_conversation_ids: string[] }
        Returns: {
          clinic_name: string
          conversation_id: string
          person_name: string
        }[]
      }
      whatsapp_number_unreachable_since: { Args: { p_account_id: string; p_phone: string }; Returns: string | null }
      patients_matching: {
        Args: { p_filters?: Json; p_clinic_id?: string }
        Returns: Database["public"]["Tables"]["patients"]["Row"][]
        SetofOptions: { from: "*"; to: "patients"; isOneToOne: false; isSetofReturn: true }
      }
      patient_segment_counts: {
        Args: { p_clinic_id?: string }
        Returns: { segment_id: string; patient_count: number }[]
      }
      patient_tags: {
        Args: never
        Returns: { tag: string; patient_count: number }[]
      }
      patient_list_counts: {
        Args: never
        Returns: {
          email_count: number
          list_id: string
          patient_count: number
          whatsapp_count: number
        }[]
      }
      can_manage_patient_list: { Args: { p_list_id: string }; Returns: boolean }
      add_matching_to_patient_list: {
        Args: { p_clinic_id?: string; p_filters: Json; p_list_id: string }
        Returns: number
      }
      remove_matching_from_patient_list: {
        Args: { p_clinic_id?: string; p_filters: Json; p_list_id: string }
        Returns: number
      }
      refresh_segment_members: {
        Args: { p_segment_id?: string }
        Returns: number
      }
      audience_members: {
        Args: { p_id: string; p_kind: string }
        Returns: { entered_at: string; patient_id: string }[]
      }
      assign_exercises_preview: {
        Args: {
          p_account_id: string
          p_clinic_id: string
          p_exercise_ids: string[]
          p_filters: Json
          p_patient_ids: string[]
        }
        Returns: Json
      }
      assign_exercises_to_patients: {
        Args: {
          p_account_id: string
          p_clinic_id: string
          p_filters: Json
          p_items: Json
          p_patient_ids: string[]
          p_schedule_id?: string
        }
        Returns: Json
      }
      audience_entries_since: {
        Args: { p_id: string; p_kind: string; p_since: string }
        Returns: { entered_at: string; patient_id: string }[]
      }
      patient_list_visit_summary: {
        Args: { p_patient_ids: string[] }
        Returns: { patient_id: string; last_visit_at: string | null; completed_count: number; next_visit_at: string | null; completed_in_plan: number }[]
      }
      undo_visit: {
        Args: { p_appointment_id: string }
        Returns: Json
      }
      return_visit_bono_session: {
        Args: { p_appointment_id: string }
        Returns: Json
      }
      void_bono: {
        Args: {
          p_package_purchase_id: string
          p_payments?: string | null
          p_payments_to?: string | null
          p_sessions?: string | null
          p_sessions_to?: string | null
        }
        Returns: Json
      }
      sms_monthly_usage: {
        Args: { p_account_id: string; p_month?: string | null }
        Returns: { sent_messages: number; sent_segments: number; received_messages: number; received_segments: number }[]
      }
      start_exercise_schedule_for: {
        Args: {
          p_account_id: string
          p_patient_ids: string[]
          p_schedule_id: string
          p_source_type_id?: string
        }
        Returns: Json
      }
      sync_patient_type: { Args: { p_type_id: string }; Returns: Json }
      team_two_factor_status: {
        Args: { p_account_id: string }
        Returns: { team_member_id: string; enrolled: boolean }[]
      }
      get_my_permissions: { Args: { target_account_id: string }; Returns: Json }
      get_patient_app_extras: { Args: { p_patient_id?: string }; Returns: Json }
      get_patient_booking_info: { Args: { p_patient_id?: string }; Returns: Json }
      get_my_family: {
        Args: never
        Returns: {
          patient_id: string
          account_id: string
          clinic_name: string
          first_name: string
          last_name: string | null
          gender: string | null
          is_self: boolean
          access: string
          basis: string | null
          relation: string | null
          link_id: string | null
        }[]
      }
      get_my_managers: {
        Args: never
        Returns: { link_id: string; manager_first_name: string; manager_last_name: string | null; basis: string; access: string; created_at: string }[]
      }
      withdraw_patient_manager: { Args: { p_link_id: string }; Returns: boolean }
      log_family_access: { Args: { p_patient_id: string; p_kind: string; p_detail?: Json }; Returns: undefined }
      acting_patient: { Args: { p_patient_id: string | null; p_clinical?: boolean }; Returns: { id: string; account_id: string }[] }
      get_appointment_type_usage: { Args: { p_account_id: string }; Returns: Json }
      reorder_appointment_types: { Args: { p_ids: string[] }; Returns: undefined }
      reorder_memberships: { Args: { p_ids: string[] }; Returns: undefined }
      reorder_referral_sources: { Args: { p_ids: string[] }; Returns: undefined }
      rename_referral_source: { Args: { p_id: string; p_name: string }; Returns: number }
      cancel_patient_appointment: { Args: { p_appointment_id: string }; Returns: Json }
      clock_time: { Args: { p_account_id: string; p_kind: string }; Returns: Database["public"]["Tables"]["time_entries"]["Row"] }
      request_time_correction: {
        Args: { p_account_id: string; p_work_date: string; p_kind: string; p_at: string; p_replaces_entry_id: string | null; p_reason: string }
        Returns: Database["public"]["Tables"]["time_corrections"]["Row"]
      }
      propose_time_correction: {
        Args: { p_team_member_id: string; p_work_date: string; p_kind: string; p_at: string; p_replaces_entry_id: string | null; p_reason: string }
        Returns: Database["public"]["Tables"]["time_corrections"]["Row"]
      }
      decide_time_correction: { Args: { p_correction_id: string; p_approve: boolean }; Returns: Database["public"]["Tables"]["time_corrections"]["Row"] }
      account_local_date: { Args: { p_account_id: string; p_at?: string }; Returns: string }
      adjust_product_stock: {
        Args: { p_product_id: string; p_delta: number; p_kind: string; p_reason?: string | null; p_unit_cost_cents?: number | null; p_supplier?: string | null }
        Returns: number
      }
      sell_products: {
        Args: { p_patient_id: string; p_items: Json; p_method: string }
        Returns: { invoice_id: string; payment_id: string; amount_cents: number; tax_rate_bp: number; description: string }[]
      }
      get_public_class_sessions: { Args: { p_slug: string; p_clinic_id: string; p_appointment_type_id: string }; Returns: Json }
      join_public_class_waitlist: {
        Args: { p_slug: string; p_session_id: string; p_first_name: string; p_last_name: string; p_email: string; p_phone: string; p_country_code?: string }
        Returns: Json
      }
      return_product_stock: { Args: { p_invoice_id: string; p_items: Json; p_reason?: string | null }; Returns: number }
      request_staff_absence: {
        Args: { p_account_id: string; p_kind: string; p_starts_on: string; p_ends_on: string; p_half_day?: boolean; p_note?: string | null }
        Returns: Database["public"]["Tables"]["staff_absences"]["Row"]
      }
      decide_staff_absence: { Args: { p_absence_id: string; p_approve: boolean }; Returns: Database["public"]["Tables"]["staff_absences"]["Row"] }
      cancel_staff_absence: { Args: { p_absence_id: string }; Returns: Database["public"]["Tables"]["staff_absences"]["Row"] }
      record_staff_absence: {
        Args: { p_team_member_id: string; p_kind: string; p_starts_on: string; p_returns_on?: string | null; p_note?: string | null }
        Returns: Database["public"]["Tables"]["staff_absences"]["Row"]
      }
      set_staff_absence_return: { Args: { p_absence_id: string; p_returns_on: string }; Returns: Database["public"]["Tables"]["staff_absences"]["Row"] }
      check_in_my_appointment: { Args: { p_appointment_id: string }; Returns: string | null }
      set_my_pain_score: { Args: { p_appointment_id: string; p_score: number }; Returns: boolean }
      my_pain_context: { Args: { p_appointment_id: string }; Returns: Json }
      get_public_booking_policy: { Args: { p_slug: string }; Returns: Json }
      my_referral_code: { Args: { p_patient_id: string }; Returns: Json }
      record_email_event: {
        Args: {
          p_provider_message_id: string
          p_event: string
          p_occurred_at: string
          p_detail?: string | null
        }
        Returns: boolean
      }
      end_exercises_for_patients: {
        Args: {
          p_account_id: string
          p_clinic_id: string
          p_exercise_ids?: string[]
          p_filters: Json
          p_patient_ids: string[]
        }
        Returns: number
      }
      exercise_program_item_list: {
        Args: { p_program_id: string }
        Returns: Json
      }
      factura_records_awaiting_aeat: {
        Args: { p_account_id: string }
        Returns: {
          factura_record_id: string
          sequence: number
          serie_number: string
          huella: string
          attempts: number
          last_status: string | null
          last_error_code: string | null
          parked: boolean
        }[]
      }
      factura_records_awaiting_aeat_summary: {
        Args: Record<string, never>
        Returns: { account_id: string; outstanding: number; parked: number; oldest_sequence: number }[]
      }
      factura_records_release_parked: { Args: { p_account_id: string }; Returns: number }
      factura_tax_type_of: { Args: { p_account_id: string }; Returns: string }
      factura_in_force: { Args: { p_factura_id: string }; Returns: { id: string; number: string }[] }
      remove_payment_and_annul: { Args: { p_payment_id: string; p_reason?: string }; Returns: undefined }
      refund_bono_payment: { Args: { p_payment_id: string; p_method: string; p_reason?: string }; Returns: string | null }
      correct_factura_data: { Args: { p_factura_id: string; p_name: string; p_nif: string; p_address: string; p_concept: string }; Returns: string }
      gift_bono: { Args: { p_bono_id: string; p_payment?: string; p_method?: string; p_reason?: string }; Returns: undefined }
      swap_bono: { Args: { p_bono_id: string; p_package_id: string; p_leftover?: string; p_method?: string; p_preview?: boolean }; Returns: Json }
      correct_payment_amount: { Args: { p_payment_id: string; p_amount_cents: number; p_reason?: string; p_bono?: string }; Returns: string | null }
      mark_visit_no_show: { Args: { p_appointment_id: string; p_payment?: string; p_method?: string }; Returns: Json }
      annul_factura: { Args: { p_factura_id: string; p_reason?: string }; Returns: string }
      verifactu_certificates_expiring: {
        Args: { p_within_days?: number }
        Returns: { account_id: string; subject: string | null; not_after: string; days_left: number }[]
      }
      factura_submission_ready_at: { Args: { p_account_id: string }; Returns: string }
      sif_indicador_multiples_ot: { Args: Record<string, never>; Returns: string }
      my_team_member_in: { Args: { p_account_id: string }; Returns: string }
      next_factura_number: { Args: { p_account_id: string; p_series?: string }; Returns: string }
      issue_factura: {
        Args: {
          p_account_id: string
          p_patient_id: string
          p_payment_id: string | null
          p_kind: string
          p_description: string
          p_amount_cents: number
          p_tax_base_cents: number
          p_tax_rate_bp: number
          p_tax_amount_cents: number
          p_tax_exemption_code?: string | null
          p_rectifies_factura_id?: string | null
        }
        Returns: { id: string; number: string }[]
      }
      verifactu_fee_locations: { Args: { p_account_id: string; p_at?: string }; Returns: number }
      verifactu_fee_out_of_sync: {
        Args: { p_limit?: number }
        Returns: { account_id: string; billed: number; due: number }[]
      }
      get_factura_numbering: { Args: { p_account_id: string }; Returns: Json }
      get_receipt_numbering: { Args: { p_account_id: string }; Returns: Json }
      set_patient_types: {
        Args: {
          p_account_id: string
          p_add: string[]
          p_clinic_id: string
          p_end_type_exercises?: boolean
          p_filters: Json
          p_patient_ids: string[]
          p_remove: string[]
        }
        Returns: Json
      }
      set_receipt_numbering: { Args: { p_account_id: string; p_next_receipt: number }; Returns: Json }
      set_factura_numbering: {
        Args: {
          p_account_id: string
          p_factura_prefix: string
          p_rectificativa_prefix: string
          p_next_factura: number | null
          p_next_rectificativa: number | null
        }
        Returns: Json
      }
      next_invoice_number: {
        Args: { p_account_id: string; p_prefix?: string }
        Returns: string
      }
      raise_invoice: {
        Args: { p_patient_id: string; p_description: string; p_amount_cents: number; p_appointment_id?: string | null; p_payment_method?: string | null }
        Returns: Json
      }
      reschedule_patient_appointment: { Args: { p_appointment_id: string; p_starts_at: string }; Returns: Json }
      get_public_booking_info: { Args: { p_slug: string }; Returns: Json }
      get_clinic_by_code: { Args: { p_slug: string }; Returns: Json }
      get_clinic_branding: { Args: { p_slug?: string; p_preview?: boolean }; Returns: Json }
      get_public_patient_doc: { Args: { p_token: string }; Returns: Json }
      lead_for_attributed_booking: { Args: { p_appointment_id: string }; Returns: string | null }
      lead_catch_up_with_appointments: { Args: { p_lead_id: string }; Returns: string | null }
      give_exercise_items: {
        Args: {
          p_account_id: string
          p_items: Json
          p_patient_ids: string[]
          p_source_type_id?: string
        }
        Returns: Json
      }
      give_patient_type_defaults: {
        Args: {
          p_account_id: string
          p_patient_ids: string[]
          p_type_id: string
        }
        Returns: Json
      }
      growth_lead_progress: {
        Args: { p_account_id: string; p_since: string; p_until?: string | null }
        Returns: { lead_id: string; contacted: boolean; booked: boolean; attended: boolean; appointment_due: boolean }[]
      }
      growth_lead_report: {
        Args: { p_account_id: string; p_since: string; p_until?: string | null }
        Returns: {
          lead_id: string
          contacted: boolean
          booked: boolean
          attended: boolean
          appointment_due: boolean
          first_contact_at: string | null
          first_appointment_at: string | null
          first_appointment_attended: boolean | null
        }[]
      }
      has_permission: {
        Args: { perm_key: string; target_account_id: string }
        Returns: boolean
      }
      has_restriction: {
        Args: { perm_key: string; target_account_id: string }
        Returns: boolean
      }
      is_account_member: {
        Args: { target_account_id: string }
        Returns: boolean
      }
      is_own_patient_account: {
        Args: { target_account_id: string }
        Returns: boolean
      }
      patient_last_attended_at: { Args: { p_patient_id: string }; Returns: string }
      patients_last_attended_at: {
        Args: { p_patient_ids: string[] }
        Returns: { patient_id: string; last_attended: string }[]
      }
      record_care_stop: {
        Args: { p_note?: string; p_patient_ids: string[]; p_reason_id: string }
        Returns: number
      }
      save_pay_plan: {
        Args: { p_from_month: string; p_plan: Json; p_team_member_id: string }
        Returns: undefined
      }
      set_own_patient: {
        Args: {
          p_note?: string
          p_patient_id: string
          p_team_member_id: string
        }
        Returns: string
      }
      decide_own_patient: {
        Args: { p_approve: boolean; p_patient_id: string }
        Returns: undefined
      }
      merge_patients: {
        Args: { p_duplicate_id: string; p_survivor_id: string }
        Returns: Json
      }
      my_accessible_invoice_ids: { Args: never; Returns: string[] }
      my_all_calendar_scope_accounts: { Args: never; Returns: string[] }
      my_all_patient_scope_accounts: { Args: never; Returns: string[] }
      my_editable_invoice_ids: { Args: never; Returns: string[] }
      my_member_account_ids: { Args: never; Returns: string[] }
      my_own_patient_access: {
        Args: never
        Returns: {
          account_id: string
          patient_id: string
        }[]
      }
      my_own_patient_ids: { Args: never; Returns: string[] }
      my_patients_scope: { Args: never; Returns: string }
      my_permitted_accounts: { Args: { perm_key: string }; Returns: string[] }
      my_team_member_id: { Args: never; Returns: string }
      my_team_member_identities: {
        Args: never
        Returns: {
          account_id: string
          team_member_id: string
        }[]
      }
      patient_family_balance_cents: {
        Args: { p_patient_id: string }
        Returns: number
      }
      patient_family_members: { Args: { p_patient_id: string }; Returns: string[] }
      patient_visit_facts: {
        Args: never
        Returns: { patient_id: string; last_appointment_at: string | null; last_no_show_at: string | null; has_future_appointment: boolean }[]
      }
      care_plan_marked_visits: {
        Args: { p_from?: string; p_to?: string; p_patient_id?: string; p_with_phase_end?: boolean }
        Returns: {
          appointment_id: string
          patient_id: string
          care_plan_id: string
          starts_at: string
          status: string
          visit_number: number
          label: string | null
          expected_appointment_type_id: string | null
          expected_type_name: string | null
          appointment_type_id: string | null
          mismatch: boolean
          /** The phase after this one, on its last visit, when the cadence changes; only with p_with_phase_end (20261123101831). */
          next_phase: Json | null
        }[]
      }
      care_plan_visit_markers_at: {
        Args: { p_patient_id: string; p_starts_at: string[]; p_exclude_appointment_id?: string; p_with_phase_end?: boolean }
        Returns: {
          starts_at: string
          visit_number: number
          label: string | null
          expected_appointment_type_id: string | null
          expected_type_name: string | null
          next_phase: Json | null
        }[]
      }
      care_plan_phase_changes: {
        Args: never
        Returns: {
          patient_id: string
          care_plan_id: string
          care_plan_name: string
          visits_per_period: number
          frequency_value: number
          frequency_unit: string
          total_visits: number
          completed_in_plan: number
          next_phase: Json
          last_visit_appointment_id: string | null
          last_visit_starts_at: string | null
          last_visit_status: string | null
          booked_after_last: number
        }[]
      }
      care_plan_visit_facts: {
        Args: never
        Returns: { patient_id: string; care_plan_id: string; last_completed_at: string | null; completed_in_plan: number; has_future_appointment: boolean }[]
      }
      waitlist_waiting_in_clinic: {
        Args: { p_clinic_id: string }
        Returns: {
          id: string
          created_at: string
          appointment_type_id: string | null
          practitioner_id: string | null
          appointment_type_name: string | null
          practitioner_name: string | null
          preferred_time_from: string | null
          preferred_time_to: string | null
        }[]
      }
      permission_scope: {
        Args: { perm_key: string; target_account_id: string }
        Returns: string
      }
      practitioner_seat_allowance: {
        Args: { target_account_id: string }
        Returns: number
      }
      prune_api_request_logs: { Args: never; Returns: undefined }
      record_app_open: {
        Args: {
          p_account_slug: string
          p_device_id: string
          p_platform: string
        }
        Returns: undefined
      }
      save_public_patient_doc: {
        Args: { p_complete?: boolean; p_fields: Json; p_token: string }
        Returns: undefined
      }
      save_public_patient_doc_draft: {
        Args: { p_fields: Json; p_token: string }
        Returns: undefined
      }
      seed_account_roles: {
        Args: { target_account_id: string }
        Returns: string
      }
      settle_imported_invoices: {
        Args: { p_account_id: string; p_limit?: number }
        Returns: number
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      slugify: { Args: { input: string }; Returns: string }
      unaccent_lower: { Args: { input: string }; Returns: string }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
