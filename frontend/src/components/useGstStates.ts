import { useEffect, useState } from "react";

import { listMasterData } from "../api/masterData";

export type GstStateOption = { code: string; name: string };

/** Active GST states / union territories from Master Data → GST States, sorted by code. */
export function useGstStates(token: string | null): GstStateOption[] {
  const [states, setStates] = useState<GstStateOption[]>([]);
  useEffect(() => {
    if (!token) return;
    let live = true;
    listMasterData(token, "gst-states")
      .then((r) => { if (live) setStates(r.items.filter((x) => x.is_active).map((x) => ({ code: String(x.data.code), name: String(x.data.name) })).sort((a, b) => a.code.localeCompare(b.code))); })
      .catch(() => { if (live) setStates([]); });
    return () => { live = false; };
  }, [token]);
  return states;
}
