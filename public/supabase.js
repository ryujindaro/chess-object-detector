import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://gponuuqqkfikmznnsuoy.supabase.co";
const SUPABASE_KEY = "sb_publishable_BQuewmFWRdMaLtg0U4fo0w_pJptC1QC";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);