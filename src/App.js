import React from "react";

import EngineeringApp from "./components/engineering_appp";
import { BIMViewerProvider } from "./context/BIMViewerContext";
import { BIMCoreProvider } from "./bim/BIMCore";

export default function App() {
  return (
    <BIMViewerProvider>
      <BIMCoreProvider>
        <EngineeringApp />
      </BIMCoreProvider>
    </BIMViewerProvider>
  );
}
