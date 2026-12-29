import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { isMobileDevice } from "../utils/deviceDetection";

/**
 * "/" — no landing page to choose from. Phones go straight to the player
 * join screen; anything else (the TV, a laptop plugged into it) goes
 * straight to the host screen. Both destinations still carry a small
 * manual-switch link for the rare case this guesses wrong.
 */
export function AutoRedirect(): null {
  const navigate = useNavigate();

  useEffect(() => {
    navigate(isMobileDevice() ? "/play" : "/host", { replace: true });
  }, [navigate]);

  return null;
}
