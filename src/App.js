import React from "react";

import EngineeringApp from "./components/engineering_appp";
import { BIMViewerProvider } from "./context/BIMViewerContext";
import { BIMCoreProvider } from "./bim/BIMCore";
import { ProjectProvider } from "./bim/ProjectContext";

export default function App() {
  return (
    <ProjectProvider>
      <BIMViewerProvider>
        <BIMCoreProvider>
          <EngineeringApp />
        </BIMCoreProvider>
      </BIMViewerProvider>
    </ProjectProvider>
  );
}
