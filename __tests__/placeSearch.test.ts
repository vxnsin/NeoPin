import { PLACE_LIMIT, parsePlaces, placeLanguage, placeSearchUrl, searchPlaces } from "../lib/placeSearch";

const feature = (coords: [number, number], props: object) => ({ type: "Feature", geometry: { type: "Point", coordinates: coords }, properties: props });

test("the url carries the query, the limit, the language and the bias", () => {
  const url = placeSearchUrl("  Würzburg Hbf ", { latitude: 49.80123456, longitude: 9.93456789 }, "de");
  expect(url).toBe(`https://photon.komoot.io/api/?q=W%C3%BCrzburg%20Hbf&limit=${PLACE_LIMIT}&lang=de&lat=49.8012&lon=9.9346`);
});

test("without a position or a known language the url leaves them out", () => {
  expect(placeSearchUrl("Paris", null, null)).toBe(`https://photon.komoot.io/api/?q=Paris&limit=${PLACE_LIMIT}`);
});

test("only the languages Photon knows are asked for", () => {
  expect(placeLanguage("de-DE")).toBe("de");
  expect(placeLanguage("en_GB")).toBe("en");
  expect(placeLanguage("FR")).toBe("fr");
  expect(placeLanguage("es-ES")).toBeNull();
  expect(placeLanguage(undefined)).toBeNull();
});

test("a town comes with its area as west, south, east, north", () => {
  const [place] = parsePlaces({
    features: [
      feature([9.93, 49.79], {
        osm_type: "R",
        osm_id: 62464,
        name: "Würzburg",
        state: "Bayern",
        country: "Deutschland",
        extent: [9.87, 49.84, 10.01, 49.71],
      }),
    ],
  });
  expect(place).toEqual({
    id: "R62464",
    name: "Würzburg",
    detail: "Deutschland",
    latitude: 49.79,
    longitude: 9.93,
    bounds: [9.87, 49.71, 10.01, 49.84],
  });
});

test("a shop shows its address and town, an address without a name is named by it", () => {
  const places = parsePlaces({
    features: [
      feature([9.9, 49.8], { osm_type: "N", osm_id: 1, name: "Bäckerei Müller", street: "Domstraße", housenumber: "4", postcode: "97070", city: "Würzburg", country: "Deutschland" }),
      feature([9.91, 49.81], { osm_type: "N", osm_id: 2, street: "Juliuspromenade", housenumber: "12", postcode: "97070", city: "Würzburg", country: "Deutschland" }),
    ],
  });
  expect(places.map((p) => [p.name, p.detail, p.bounds])).toEqual([
    ["Bäckerei Müller", "Domstraße 4, 97070 Würzburg, Deutschland", null],
    ["Juliuspromenade 12", "97070 Würzburg, Deutschland", null],
  ]);
});

test("entries without a position or a name, and repeats, are left out", () => {
  const places = parsePlaces({
    features: [
      feature([9.9, 49.8], { osm_type: "N", osm_id: 1, name: "A" }),
      feature([9.9, 49.8], { osm_type: "N", osm_id: 1, name: "A" }),
      { properties: { name: "No geometry" } },
      feature([9.9, 49.8], { osm_type: "W", osm_id: 3 }),
      feature([Number.NaN, 49.8], { osm_type: "N", osm_id: 4, name: "Broken" }),
    ],
  });
  expect(places.map((p) => p.name)).toEqual(["A"]);
  expect(parsePlaces(null)).toEqual([]);
  expect(parsePlaces({ features: "nope" })).toEqual([]);
});

test("a failed answer rejects, a good one is parsed", async () => {
  const fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
  await expect(searchPlaces("Paris", null, null)).rejects.toThrow("HTTP 503");

  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ features: [feature([2.35, 48.85], { osm_type: "R", osm_id: 7, name: "Paris" })] }) });
  await expect(searchPlaces("Paris", null, "fr")).resolves.toMatchObject([{ name: "Paris", latitude: 48.85, longitude: 2.35 }]);
  expect(fetchMock.mock.calls[1][0]).toContain("lang=fr");
});
