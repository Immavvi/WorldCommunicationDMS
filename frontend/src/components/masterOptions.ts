export const TERMS_CONTEXTS: ReadonlyArray<readonly [string, string]> = [
  ["GENERAL", "General"], ["PURCHASE", "Purchase Order"], ["SALES_QUOTATION", "Sales Quotation"],
  ["INVOICE", "Invoice"], ["DELIVERY_CHALLAN", "Delivery Challan"], ["RAILWAY", "Railway"], ["RAILWAY_INVOICE", "Railway Tax Invoice"], ["NON_RAILWAY", "Non-Railway"],
];

// Suggested starting categories for a networking and railway-signalling supplier.
export const CATEGORY_SUGGESTIONS: ReadonlyArray<{ group: string; items: ReadonlyArray<readonly [string, string, string]> }> = [
  { group: "Networking", items: [
    ["NET-SWITCH", "Network Switches", "Managed and unmanaged Ethernet switches, including PoE and industrial (ruggedised) switches."],
    ["NET-ROUTER", "Routers", "Enterprise, branch and industrial routers."],
    ["NET-FIREWALL", "Firewalls & Security Appliances", "Firewalls, UTM and network access control appliances."],
    ["NET-WIRELESS", "Wireless Access Points & Controllers", "Wi-Fi access points, wireless controllers and antennas."],
    ["NET-OPTICS", "Optical Transceivers", "SFP, SFP+ and other optical transceiver modules."],
    ["NET-MEDIACONV", "Media Converters", "Fibre-to-copper media converters and fibre multiplexers."],
    ["NET-NMS", "Network Management Software", "Network management, monitoring and licensing."],
  ] },
  { group: "Cabling & Passive", items: [
    ["CAB-OFC", "Optical Fibre Cable", "Armoured and unarmoured optical fibre cable (OFC)."],
    ["CAB-COPPER", "Copper & UTP Cable", "Cat6 / Cat6A UTP and other copper data cable."],
    ["CAB-PATCH", "Patch Cords & Pigtails", "Fibre and copper patch cords, pigtails and adaptors."],
    ["CAB-JOINT", "Joint Closures & Cable Accessories", "Optical joint closures, glands and fittings."],
    ["PAS-FDMS", "FDMS / LIU / Fibre Termination", "Fibre distribution management systems, LIUs and splice trays."],
    ["PAS-RACK", "Racks & Enclosures", "Network racks, cabinets and wall-mount enclosures."],
  ] },
  { group: "GPON", items: [
    ["NET-GPON", "GPON Equipment", "Gigabit passive optical network equipment: OLT, ONT / ONU and PON (splitters and optics)."],
  ] },
  { group: "HDPE Telecom Duct", items: [
    ["TEL-DUCT", "HDPE Telecom Duct", "HDPE ducts for underground optical fibre cable: PLB, DWC and microducts, with their accessories."],
  ] },
  { group: "Signalling", items: [
    ["SIG-AXLE", "Axle Counters", "Digital axle counters and their evaluators and detection points."],
    ["SIG-RELAY", "Signalling Relays", "Safety relays and relay-based interlocking equipment."],
    ["SIG-INTERLOCK", "Electronic Interlocking", "Solid state / electronic interlocking systems."],
    ["SIG-IPS", "Integrated Power Supply (IPS)", "Integrated power supply systems for signalling."],
    ["SIG-TRACK", "Track Circuits & Detection", "Track circuit and train detection equipment."],
    ["SIG-FIELD", "Signals & Field Equipment", "Signal lamps, point machines and trackside units."],
    ["SIG-CABLE", "Signalling Cable", "Signalling and quad cables."],
  ] },
  { group: "Telecom & Power", items: [
    ["TEL-IPTEL", "IP Telephony & Voice", "IP phones, voice gateways and control-room voice systems."],
    ["TEL-TRANSMISSION", "Transmission & Multiplexers", "Optical transmission, multiplexer and aggregation equipment."],
    ["TEL-SURVEILLANCE", "CCTV & Surveillance", "Cameras, recorders and video management."],
    ["TEL-PA", "Public Address & Display", "Public address and passenger information equipment."],
    ["PWR-UPS", "UPS, Batteries & Power", "UPS, batteries, chargers and SMPS."],
  ] },
];

// Product types offered under a category: [code, name, description, tracking class].
export const PRODUCT_TYPE_SUGGESTIONS: Record<string, ReadonlyArray<readonly [string, string, string, string]>> = {
  "NET-GPON": [
    ["GPON-OLT", "GPON OLT (Optical Line Terminal)", "Central-office GPON Optical Line Terminal with PON line cards, controlling and scheduling traffic to the ONTs.", "SERIALIZED"],
    ["GPON-OLT-CARD", "GPON OLT PON Line Card", "PON line card for an OLT chassis; each PON port serves one optical distribution network.", "SERIALIZED"],
    ["GPON-ONT", "GPON ONT (Optical Network Terminal)", "Customer-side GPON terminal that converts the optical signal to Ethernet, Wi-Fi and voice.", "SERIALIZED"],
    ["GPON-ONU", "GPON ONU (Optical Network Unit)", "Multi-user or outdoor GPON optical network unit.", "SERIALIZED"],
    ["PON-SPLITTER-1-4", "PON Splitter 1:4", "Passive optical splitter, 1:4 split ratio (PLC).", "QUANTITY_TRACKED"],
    ["PON-SPLITTER-1-8", "PON Splitter 1:8", "Passive optical splitter, 1:8 split ratio (PLC).", "QUANTITY_TRACKED"],
    ["PON-SPLITTER-1-16", "PON Splitter 1:16", "Passive optical splitter, 1:16 split ratio (PLC).", "QUANTITY_TRACKED"],
    ["PON-SPLITTER-1-32", "PON Splitter 1:32", "Passive optical splitter, 1:32 split ratio (PLC).", "QUANTITY_TRACKED"],
    ["PON-SPLITTER-1-64", "PON Splitter 1:64", "Passive optical splitter, 1:64 split ratio (PLC).", "QUANTITY_TRACKED"],
    ["PON-SFP", "GPON OLT SFP Optical Module", "Class B+ / C+ GPON SFP optical module for the OLT PON port.", "SERIALIZED"],
  ],
  "PAS-FDMS": [
    ["FDMS-6", "FDMS 6 Port", "Fibre distribution management system, 6 port, with splice tray and adaptors.", "QUANTITY_TRACKED"],
    ["FDMS-8", "FDMS 8 Port", "Fibre distribution management system, 8 port, with splice tray and adaptors.", "QUANTITY_TRACKED"],
    ["FDMS-12", "FDMS 12 Port", "Fibre distribution management system, 12 port, with splice tray and adaptors.", "QUANTITY_TRACKED"],
    ["FDMS-24", "FDMS 24 Port", "Fibre distribution management system, 24 port, with splice tray and adaptors.", "QUANTITY_TRACKED"],
    ["FDMS-48", "FDMS 48 Port", "Fibre distribution management system, 48 port, with splice tray and adaptors.", "QUANTITY_TRACKED"],
  ],
  "TEL-DUCT": [
    ["DUCT-PLB-32", "PLB HDPE Telecom Duct 32/26 mm", "Permanently lubricated (PLB) HDPE duct, 32 mm OD / 26 mm ID, for underground optical fibre cable. TEC GR/FA/CDS-008 / RDSO SPN/TC/45.", "QUANTITY_TRACKED"],
    ["DUCT-PLB-40", "PLB HDPE Telecom Duct 40/33 mm", "Permanently lubricated (PLB) HDPE duct, 40 mm OD / 33 mm ID, for underground optical fibre cable. TEC GR/FA/CDS-008 / RDSO SPN/TC/45.", "QUANTITY_TRACKED"],
    ["DUCT-PLB-50", "PLB HDPE Telecom Duct 50/42 mm", "Permanently lubricated (PLB) HDPE duct, 50 mm OD / 42 mm ID, for underground optical fibre cable. TEC GR/FA/CDS-008 / RDSO SPN/TC/45.", "QUANTITY_TRACKED"],
    ["DUCT-DWC", "DWC HDPE Duct (Double Wall Corrugated)", "Double wall corrugated HDPE duct with a corrugated outer and smooth inner wall, as per IS 14930.", "QUANTITY_TRACKED"],
    ["DUCT-MICRO-14", "HDPE Microduct 14/10 mm", "HDPE microduct, 14 mm OD / 10 mm ID, for blown micro fibre cable.", "QUANTITY_TRACKED"],
    ["DUCT-COUPLER", "HDPE Duct Coupler", "Push-fit coupler for joining HDPE ducts.", "QUANTITY_TRACKED"],
    ["DUCT-ENDPLUG", "HDPE Duct End Plug / Sealing Cap", "End plug and sealing cap for HDPE duct.", "QUANTITY_TRACKED"],
  ],
};
