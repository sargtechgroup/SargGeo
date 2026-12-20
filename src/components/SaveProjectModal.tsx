import { useState } from 'react';
import { X, Save, Download, FolderOpen, Trash2, Tag, Layers, Map as MapIcon } from 'lucide-react';
import type { ParsedDataset, GeoFeature } from '../engine/geoConverter.ts';
import type { MapOverlayLayer } from './AddDataModal.tsx';

export interface SavedMapProject {
  id: string;
  title: string;
  description: string;
  tags: string[];
  savedAt: string;
  basemap: string;
  view: { lat: number; lng: number; zoom: number };
  datasets: ParsedDataset[];
  overlays: MapOverlayLayer[];
  drawnFeatures: GeoFeature[];
}

interface SaveProjectModalProps {
  mode: 'save' | 'open';
  initialTitle: string;
  initialDescription: string;
  layerCount: number;
  overlayCount: number;
  sketchCount: number;
  mapTypeLabel: string;
  savedProjects: SavedMapProject[];
  onClose: () => void;
  onSaveProject: (meta: { title: string; description: string; tags: string[] }, downloadFile: boolean) => void;
  onOpenProject: (project: SavedMapProject) => void;
  onDeleteProject: (id: string) => void;
  onImportFromDisk: () => void;
}

export function SaveProjectModal({
  mode,
  initialTitle,
  initialDescription,
  layerCount,
  overlayCount,
  sketchCount,
  mapTypeLabel,
  savedProjects,
  onClose,
  onSaveProject,
  onOpenProject,
  onDeleteProject,
  onImportFromDisk,
}: SaveProjectModalProps) {
  const [title, setTitle] = useState(initialTitle || 'Untitled GeoCenter Map');
  const [description, setDescription] = useState(initialDescription || '');
  const [tagsInput, setTagsInput] = useState('');

  const parsedTags = tagsInput
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        {/* Distinct Slate/Teal Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 to-teal-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {mode === 'save' ? (
              <Save className="w-4 h-4 text-teal-300" />
            ) : (
              <FolderOpen className="w-4 h-4 text-sky-300" />
            )}
            <h2 className="font-bold text-sm">
              {mode === 'save' ? 'Save Map Project' : 'Open Saved Map'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'save' ? (
          <div className="p-5 space-y-4">
            {/* Live Snapshot Summary Pills */}
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-medium flex items-center gap-1">
                <Layers className="w-3 h-3 text-sky-600" />
                {layerCount} layers · {overlayCount} overlays · {sketchCount} sketches
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-teal-50 text-teal-800 font-medium flex items-center gap-1">
                <MapIcon className="w-3 h-3 text-teal-600" />
                {mapTypeLabel}
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Project Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. West Ridge Survey — Topo & Parcels"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Notes &amp; Description
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe layers, coordinate system notes, or survey context..."
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Tag className="w-3 h-3 text-slate-400" />
                Tags (comma-separated, optional)
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="e.g. survey, field-work, parcels"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-teal-500"
              />
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Cancel
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onSaveProject(
                      { title: title.trim() || 'Untitled Map', description: description.trim(), tags: parsedTags },
                      true
                    )
                  }
                  className="px-3.5 py-2 rounded-xl border border-slate-200 hover:border-teal-400 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-teal-600" />
                  Save &amp; Download (0.25 cr)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSaveProject(
                      { title: title.trim() || 'Untitled Map', description: description.trim(), tags: parsedTags },
                      false
                    )
                  }
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save to Library (0.25 cr)
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            {savedProjects.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 space-y-2">
                <p>No saved map projects in your browser library yet.</p>
                <p>Click <strong>Save</strong> on any map to store it here, or import a file from disk.</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {savedProjects.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => onOpenProject(p)}
                    className="p-3.5 rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 cursor-pointer transition flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="font-bold text-xs text-slate-900 truncate">{p.title}</div>
                      {p.description && (
                        <p className="text-[11px] text-slate-600 line-clamp-2">{p.description}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                        <span>{new Date(p.savedAt).toLocaleString()}</span>
                        <span>•</span>
                        <span>{p.datasets.length} layers</span>
                        {p.tags.map((tag) => (
                          <span key={tag} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteProject(p.id);
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                      title="Delete saved map"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onImportFromDisk();
                }}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Import .geocenter.json from Disk
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
