// Ocean regions for the comparison chart.
// Boxes are in degrees; longitude is 0–360 °E, same as the map. Land cells inside a box
// are ignored automatically, so each box only averages ocean.
export const REGIONS = [
  { id: "north-atlantic",    name: "North Atlantic",          lat: [10, 45],   lon: [280, 360] },
  { id: "subpolar-atlantic", name: "Subpolar North Atlantic", lat: [50, 62],   lon: [300, 360] },
  { id: "tropical-pacific",  name: "Tropical Pacific",        lat: [-10, 10],  lon: [150, 280] },
  { id: "north-pacific",     name: "North Pacific",           lat: [25, 60],   lon: [140, 230] },
  { id: "indian",            name: "Indian Ocean",            lat: [-30, 25],  lon: [40, 100] },
  { id: "southern",          name: "Southern Ocean",          lat: [-70, -50], lon: [0, 360] },
  { id: "mediterranean",     name: "Mediterranean",           lat: [30, 45],   lon: [0, 36] },
  { id: "california",        name: "California Current",      lat: [25, 45],   lon: [230, 245] },
];
