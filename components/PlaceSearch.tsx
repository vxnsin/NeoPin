import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import * as Location from "expo-location";
import useThemeManager from "@/hooks/useThemeManager";
import { PLACE_DELAY_MS, PLACE_MIN_CHARS, placeLanguage, searchPlaces, type Place } from "@/lib/placeSearch";

type Props = {
  top: number;
  // A place was picked: the map flies there and pins it.
  onPick: (place: Place) => void;
  // The search was closed: the pin goes.
  onClear: () => void;
};

type Status = "idle" | "loading" | "done" | "failed";

const LANG = placeLanguage(Intl.DateTimeFormat().resolvedOptions().locale);

// The place search on the map, top left across from the 3D switch. Closed it is a round button,
// open a field with the results under it.
export default function PlaceSearch({ top, onPick, onClear }: Props) {
  const { colors: c } = useThemeManager();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [listShown, setListShown] = useState(true);
  const [results, setResults] = useState<Place[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [near, setNear] = useState<{ latitude: number; longitude: number } | null>(null);
  // Typing after a pick searches again, the picked name itself does not.
  const picked = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    Location.getLastKnownPositionAsync()
      .then((p) => p && setNear({ latitude: p.coords.latitude, longitude: p.coords.longitude }))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    const query = text.trim();
    if (!open || query.length < PLACE_MIN_CHARS || query === picked.current) {
      setResults([]);
      setStatus("idle");
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      setStatus("loading");
      searchPlaces(query, near, LANG, abort.signal)
        .then((found) => {
          if (abort.signal.aborted) return;
          setResults(found);
          setStatus("done");
        })
        .catch(() => {
          if (!abort.signal.aborted) setStatus("failed");
        });
    }, PLACE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [text, open, near]);

  const close = () => {
    Keyboard.dismiss();
    setOpen(false);
    setText("");
    setResults([]);
    picked.current = null;
    onClear();
  };

  const pick = (place: Place) => {
    Keyboard.dismiss();
    picked.current = place.name;
    setText(place.name);
    setListShown(false);
    onPick(place);
  };

  if (!open) {
    return (
      <Pressable
        style={[styles.button, { top, backgroundColor: c.raised }]}
        onPress={() => {
          setListShown(true);
          setOpen(true);
        }}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel="Search places"
      >
        <MaterialIcons name="search" size={24} color={c.primary} />
      </Pressable>
    );
  }

  const hint =
    status === "loading"
      ? null
      : status === "failed"
        ? "Search failed. Check the connection."
        : status === "done" && results.length === 0
          ? "No places found."
          : null;
  const showList = listShown && (status === "loading" || results.length > 0 || hint !== null);

  return (
    <View style={[styles.host, { top }]}>
      <View style={[styles.field, { backgroundColor: c.raised }]}>
        <MaterialIcons name="search" size={22} color={c.muted} />
        <TextInput
          style={[styles.input, { color: c.primary }]}
          value={text}
          onChangeText={(value) => {
            picked.current = null;
            setListShown(true);
            setText(value);
          }}
          onFocus={() => setListShown(true)}
          placeholder="Search places"
          placeholderTextColor={c.muted}
          autoFocus
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="never"
          accessibilityLabel="Search places"
        />
        {status === "loading" && <ActivityIndicator size="small" color={c.muted} />}
        <Pressable onPress={close} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close search">
          <MaterialIcons name="close" size={22} color={c.primary} />
        </Pressable>
      </View>

      {showList && (
        <View style={[styles.list, { backgroundColor: c.raised }]}>
          {hint !== null && <Text style={[styles.hint, { color: c.muted }]}>{hint}</Text>}
          {hint === null && results.length === 0 && <Text style={[styles.hint, { color: c.muted }]}>Searching…</Text>}
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 340 }}>
            {results.map((place, i) => (
              <Pressable
                key={place.id}
                onPress={() => pick(place)}
                style={({ pressed }) => [styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.subtle }, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
                accessibilityLabel={[place.name, place.detail].filter(Boolean).join(", ")}
              >
                <MaterialIcons name="place" size={22} color={c.secondary} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.name, { color: c.primary }]} numberOfLines={1}>
                    {place.name}
                  </Text>
                  {!!place.detail && (
                    <Text style={[styles.detail, { color: c.muted }]} numberOfLines={1}>
                      {place.detail}
                    </Text>
                  )}
                </View>
              </Pressable>
            ))}
          </ScrollView>
          <Text style={[styles.credit, { color: c.muted }]}>Search by Photon · © OpenStreetMap</Text>
        </View>
      )}
    </View>
  );
}

const shadow = {
  shadowColor: "#000",
  shadowOpacity: 0.18,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 6,
};

const styles = StyleSheet.create({
  button: { position: "absolute", left: 12, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", ...shadow },
  host: { position: "absolute", left: 12, right: 12, zIndex: 20 },
  field: { flexDirection: "row", alignItems: "center", gap: 8, height: 48, borderRadius: 24, paddingHorizontal: 14, ...shadow },
  input: { flex: 1, fontSize: 16, paddingVertical: 0 },
  list: { marginTop: 8, borderRadius: 18, paddingVertical: 4, overflow: "hidden", ...shadow },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  name: { fontSize: 15.5, fontWeight: "600" },
  detail: { fontSize: 13, marginTop: 1 },
  hint: { fontSize: 14, paddingHorizontal: 14, paddingVertical: 12 },
  credit: { fontSize: 10.5, paddingHorizontal: 14, paddingTop: 4, paddingBottom: 8 },
});
