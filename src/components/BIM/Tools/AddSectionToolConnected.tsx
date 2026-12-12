import { useDispatch, useSelector } from 'react-redux';
import { AddSectionTool } from './AddSectionTool';
import type { CutPlane } from '../Views/sectionTypes';

// ASSUMPTION: adjust this one import to your store. Expected:
//   addSection(label: string, cut_plane: CutPlane)  -> action / thunk that saves to DB
//   selectSections(state)                           -> Section[]
import { addSection, selectSections } from '@/store/sectionsSlice';

/** Navigator right-click -> "Add Section" mounts this. */
export function AddSectionToolConnected({ onDone }: { onDone?: () => void }) {
  const dispatch = useDispatch();
  const sections = useSelector(selectSections) as { label: string }[];
  return (
    <AddSectionTool
      existingLabels={sections.map((s) => s.label)}
      onAddSection={(label: string, cutPlane: CutPlane) => dispatch(addSection(label, cutPlane) as never)}
      onDone={onDone}
    />
  );
}
