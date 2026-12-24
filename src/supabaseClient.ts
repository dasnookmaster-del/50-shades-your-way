import { createClient } from '@supabase/supabase-js';

// Replace these two placeholders with your actual Supabase keys:
// Find them in Supabase Dashboard -> Project Settings -> API
const supabaseUrl = 'https://qxqvvakdywootpcdfohf.supabase.co/';
const supabaseAnonKey = 'sb_publishable_kliQ_abkOmcivBOFcIgxSg_LOH4I17L';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
