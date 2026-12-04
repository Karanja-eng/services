import React from "react";

import EngineeringApp from "./components/engineering_appp";
import { BIMViewerProvider } from "./context/BIMViewerContext";

export default function App() {
  return (
    <BIMViewerProvider>
      <EngineeringApp />
    </BIMViewerProvider>
  );
}
