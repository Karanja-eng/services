import React from "react";

import EngineeringApp from "./components/engineering_appp";
import { ProjectProvider } from "./bim/ProjectContext";

export default function App() {
  return (
    <ProjectProvider>
      <EngineeringApp />
    </ProjectProvider>
  );
}
