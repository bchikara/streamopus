import { API_BASE_URL } from '@/lib/api-config';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { logger } from '@/lib/logger';
import { cleanRich } from '@/lib/text/cleanRich';

const getAuthHeaders = (): Record<string, string> => {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** `onSaved` runs after each successful save (the shared prompter tells its readers). */
export function useScriptTeleprompter(sessionId: string, onSaved?: () => void) {
  const { showToast } = useToast();
  const { user } = useUserProfile();

  // Script/Teleprompter state
  const [showScriptMenu, setShowScriptMenu] = useState(false);
  const [showScriptEditor, setShowScriptEditor] = useState(false);
  const [showTeleprompter, setShowTeleprompter] = useState(false);
  const [scriptContent, setScriptContent] = useState('');
  const [currentFontSize, setCurrentFontSize] = useState(14); // Default font size in px
  const scriptEditorRef = useRef<HTMLDivElement>(null);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // REST helpers for script operations
  const getScript = async (sessionId: string) => {
    const response = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/script`, {
      credentials: 'include',
      headers: getAuthHeaders(),
    });
    if (!response.ok) throw new Error('Failed to fetch script');
    const data = await response.json();
    return { data: { sessionScript: data.script } };
  };

  const updateScript = async (sessionId: string, content: string) => {
    const response = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/script`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ content }),
    });
    if (!response.ok) throw new Error('Failed to save script');
    return { data: { updateSessionScript: content } };
  };

  // Load script from backend via REST
  const loadScript = async () => {
    try {
      const { data } = await getScript(sessionId);
      if (data?.sessionScript) {
        if (scriptEditorRef.current) {
          // Another member's saved script: only plain structure tags survive (lib/text/cleanRich.ts).
          scriptEditorRef.current.innerHTML = cleanRich(data.sessionScript);
        }
      }
    } catch (error) {
      logger.error('❌ [Script] Error loading script:', error);
    }
  };

  // Load script when editor opens - with slight delay for ref
  useEffect(() => {
    if (showScriptEditor && user && scriptEditorRef.current) {
      // Small delay to ensure ref is mounted
      setTimeout(() => {
        loadScript();
      }, 100);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadScript is recreated every render; this effect must only fire when the editor opens (showScriptEditor/user change). The setTimeout handles ref-mount timing, so scriptEditorRef.current is intentionally not a dep.
  }, [showScriptEditor, user]);

  // Cleanup save timeout on unmount
  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, []);

  // Save script to backend via REST
  const saveScript = async (content: string) => {
    try {
      await updateScript(sessionId, content);
      onSaved?.();
      showToast('success', 'Script saved successfully', 3000);
    } catch (error) {
      logger.error('❌ [Script] Save error:', error);
      showToast('error', 'Failed to save script', 3000);
    }
  };

  // Debounced save handler
  const handleScriptChange = () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      if (scriptEditorRef.current) {
        const content = scriptEditorRef.current.innerHTML;
        saveScript(content);
      }
    }, 2000); // 2 second debounce
  };

  // Open teleprompter with current script content
  const handleOpenTeleprompter = async (
    setPinnedParticipantId: (id: string | null) => void,
    setCarouselPage: (page: number) => void,
  ) => {
    // Get current script content from editor
    let content = scriptEditorRef.current?.innerHTML || '';

    // If no content in editor, try to load from database
    if (!content || content.trim() === '') {
      try {
        const { data } = await getScript(sessionId);
        if (data?.sessionScript) {
          content = data.sessionScript;
        }
      } catch (error) {
        logger.error('❌ [Teleprompter] Error loading script:', error);
      }
    }

    // Close script editor if open
    setShowScriptEditor(false);

    // Pin the local user's video
    setPinnedParticipantId('local');
    setCarouselPage(0);

    setScriptContent(content);
    setShowTeleprompter(true);
    setShowScriptMenu(false);
  };

  // Close teleprompter
  const handleCloseTeleprompter = () => {
    setShowTeleprompter(false);
    // Optionally unpin the video when closing
    // setPinnedParticipantId(null);
  };

  // Text formatting functions
  const applyFormat = (command: string, value?: string) => {
    document.execCommand(command, false, value);
    scriptEditorRef.current?.focus();
  };

  const increaseFontSize = () => {
    const newSize = Math.min(currentFontSize + 2, 32); // Max 32px
    setCurrentFontSize(newSize);
    applyFormat('fontSize', '7'); // fontSize 7 is largest, we'll override with CSS
    if (scriptEditorRef.current) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const span = document.createElement('span');
        span.style.fontSize = `${newSize}px`;
        range.surroundContents(span);
      } else {
        // Apply to entire editor if no selection
        scriptEditorRef.current.style.fontSize = `${newSize}px`;
      }
    }
  };

  const decreaseFontSize = () => {
    const newSize = Math.max(currentFontSize - 2, 10); // Min 10px
    setCurrentFontSize(newSize);
    if (scriptEditorRef.current) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const span = document.createElement('span');
        span.style.fontSize = `${newSize}px`;
        range.surroundContents(span);
      } else {
        // Apply to entire editor if no selection
        scriptEditorRef.current.style.fontSize = `${newSize}px`;
      }
    }
  };

  // Click outside to close script menu
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      // Check if click is outside the script menu container
      if (showScriptMenu && !target.closest('.script-menu-container')) {
        setShowScriptMenu(false);
      }
    };

    // Only add listener when menu is open
    if (showScriptMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showScriptMenu]);

  return {
    // State
    showScriptMenu,
    setShowScriptMenu,
    showScriptEditor,
    setShowScriptEditor,
    showTeleprompter,
    setShowTeleprompter,
    scriptContent,
    setScriptContent,
    currentFontSize,
    setCurrentFontSize,
    // Refs
    scriptEditorRef,
    saveTimeoutRef,
    // Functions
    getScript,
    updateScript,
    loadScript,
    saveScript,
    handleScriptChange,
    handleOpenTeleprompter,
    handleCloseTeleprompter,
    applyFormat,
    increaseFontSize,
    decreaseFontSize,
  };
}
