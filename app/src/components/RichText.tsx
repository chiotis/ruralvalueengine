import { Linking, Text, View } from "react-native";
import { parseRich } from "../lib/html";
import { colors, font, inter, space } from "../lib/theme";

/**
 * WordPress rich text as native text: paragraphs, bold, italics, lists, headings, line breaks and links
 * (web, email and phone only). No HTML is ever rendered as such.
 */
export function RichText({ html, muted, size = font.body, gap = space.md }: { html: string | null | undefined; muted?: boolean; size?: number; gap?: number }) {
  const blocks = parseRich(html);
  if (!blocks.length) return null;
  const color = muted ? colors.textMuted : colors.text;
  const line = Math.ceil(size * 1.45);
  return (
    <View style={{ gap }}>
      {blocks.map((b, i) => (
        <View key={i} style={b.kind === "li" ? { flexDirection: "row", gap: space.sm, paddingLeft: space.xs } : undefined}>
          {b.kind === "li" && <Text style={{ fontFamily: inter, fontSize: size, lineHeight: line, color: colors.greenOnSoft }}>•</Text>}
          <Text
            style={{
              flex: b.kind === "li" ? 1 : undefined,
              fontFamily: inter,
              fontSize: b.kind === "h" ? size + 3 : size,
              lineHeight: b.kind === "h" ? line + 4 : line,
              fontWeight: b.kind === "h" ? "800" : "400",
              color,
            }}
          >
            {b.runs.map((r, j) => (
              <Text
                key={j}
                onPress={r.href ? () => void Linking.openURL(r.href!) : undefined}
                style={{
                  fontWeight: r.bold || b.kind === "h" ? "700" : undefined,
                  fontStyle: r.italic ? "italic" : undefined,
                  color: r.href ? colors.greenOnSoft : undefined,
                  textDecorationLine: r.href ? "underline" : undefined,
                }}
              >
                {r.text}
              </Text>
            ))}
          </Text>
        </View>
      ))}
    </View>
  );
}
