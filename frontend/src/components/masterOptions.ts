export const TERMS_CONTEXTS: ReadonlyArray<readonly [string, string]> = [
  ["GENERAL", "General"], ["PURCHASE", "Purchase Order"], ["SALES_QUOTATION", "Sales Quotation"],
  ["INVOICE", "Invoice"], ["DELIVERY_CHALLAN", "Delivery Challan"], ["RAILWAY", "Railway"], ["NON_RAILWAY", "Non-Railway"],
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
    ["CAB-JOINT", "Joint Closures & Cable Accessories", "Optical joint closures, glands, ducts and fittings."],
    ["PAS-FDMS", "FDMS / LIU / Fibre Termination", "Fibre distribution management systems, LIUs and splice trays."],
    ["PAS-RACK", "Racks & Enclosures", "Network racks, cabinets and wall-mount enclosures."],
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
