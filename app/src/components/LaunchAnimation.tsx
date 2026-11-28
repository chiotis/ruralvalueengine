import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { colors, inter } from "../lib/theme";

// Keep the native splash (the logo on the brand green) until this animation takes over, so there's no flash.
void SplashScreen.preventAutoHideAsync().catch(() => {});

const LOGO = 112;

/**
 * Opening animation: the ruralgreece.gr "R" grows in with two soft rings spreading out like its
 * signal arcs, the name fades up underneath, then the whole layer fades away to show the app.
 */
export function LaunchAnimation() {
  const [done, setDone] = useState(false);
  const logo = useRef(new Animated.Value(0)).current;
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const word = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
    const ring = (v: Animated.Value) => Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    Animated.sequence([
      Animated.spring(logo, { toValue: 1, friction: 6, tension: 70, useNativeDriver: true }),
      Animated.parallel([ring(ring1), Animated.sequence([Animated.delay(180), ring(ring2)]), Animated.timing(word, { toValue: 1, duration: 450, delay: 120, useNativeDriver: true })]),
      Animated.delay(250),
      Animated.timing(out, { toValue: 0, duration: 380, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start(() => setDone(true));
  }, [logo, ring1, ring2, word, out]);

  if (done) return null;
  const ringStyle = (v: Animated.Value) => ({
    opacity: v.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.5, 0] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 2.4] }) }],
  });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.wrap, { opacity: out }]}>
      <View style={styles.center}>
        <Animated.View style={[styles.ring, ringStyle(ring1)]} />
        <Animated.View style={[styles.ring, ringStyle(ring2)]} />
        <Animated.Image
          source={require("../../assets/brand-mark.png")}
          style={[
            styles.logo,
            {
              opacity: logo.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
              transform: [{ scale: logo.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }],
            },
          ]}
        />
      </View>
      <Animated.Text
        style={[
          styles.word,
          { opacity: word, transform: [{ translateY: word.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] },
        ]}
      >
        Rural Greece
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.background, alignItems: "center", justifyContent: "center", zIndex: 100, elevation: 100 },
  center: { width: LOGO, height: LOGO, alignItems: "center", justifyContent: "center" },
  logo: { width: LOGO, height: LOGO, borderRadius: 26 },
  ring: { position: "absolute", width: LOGO, height: LOGO, borderRadius: LOGO / 2, borderWidth: 3, borderColor: colors.green },
  word: { marginTop: 28, fontFamily: inter, fontSize: 22, lineHeight: 28, fontWeight: "800", color: colors.text, letterSpacing: 0.5 },
});
