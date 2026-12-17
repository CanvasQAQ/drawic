export interface DeviceActions {
  save: () => boolean;
  undo: () => void;
  redo: () => void;
  remove: () => void;
}
export interface LibraryActions {
  saveAll: (editorDirty: boolean) => Promise<boolean>;
  command: (command: string) => void;
}
