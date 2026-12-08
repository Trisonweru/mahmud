import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * On every navigation, start the new page at the top — or at the #section the link
 * points to. Keyed on location.key so clicking a link to the page you're already on
 * (e.g. a footer link) still scrolls up.
 */
export const ScrollToTop = () => {
  const { pathname, hash, key } = useLocation();

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (hash) {
      const id = decodeURIComponent(hash.slice(1));
      let tries = 0;
      let frame = 0;
      const seek = () => {
        const el = document.getElementById(id);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (tries++ < 30) {
          frame = window.requestAnimationFrame(seek);
        } else {
          window.scrollTo(0, 0);
        }
      };
      seek();
      return () => window.cancelAnimationFrame(frame);
    }

    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [pathname, hash, key]);

  return null;
};
