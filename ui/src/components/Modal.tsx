import React, { createContext, useContext, useState, useCallback } from 'react';

const ModalContext = createContext(null);

export function ModalProvider({ children }) {
  const [modal, setModal] = useState(null);

  const confirm = useCallback(({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) => {
    return new Promise((resolve) => {
      setModal({
        type: 'confirm',
        title,
        message,
        confirmLabel,
        cancelLabel,
        danger,
        onConfirm: () => { setModal(null); resolve(true); },
        onCancel: () => { setModal(null); resolve(false); },
      });
    });
  }, []);

  const prompt = useCallback(({ title, message, placeholder = '', confirmLabel = 'Submit', cancelLabel = 'Cancel' }) => {
    return new Promise((resolve) => {
      setModal({
        type: 'prompt',
        title,
        message,
        placeholder,
        confirmLabel,
        cancelLabel,
        onConfirm: (value) => { setModal(null); resolve(value); },
        onCancel: () => { setModal(null); resolve(null); },
      });
    });
  }, []);

  const alert = useCallback(({ title, message, confirmLabel = 'OK' }) => {
    return new Promise<void>((resolve) => {
      setModal({
        type: 'alert',
        title,
        message,
        confirmLabel,
        onConfirm: () => { setModal(null); resolve(); },
      });
    });
  }, []);

  return (
    <ModalContext.Provider value={{ confirm, prompt, alert }}>
      {children}
      {modal && <ModalRender modal={modal} />}
    </ModalContext.Provider>
  );
}

function ModalRender({ modal }) {
  const [value, setValue] = useState('');

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (modal.type === 'prompt') modal.onConfirm(value);
    else modal.onConfirm();
  };

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget && modal.onCancel) modal.onCancel();
  };

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div className="modal-box" onKeyDown={(e) => e.key === 'Escape' && modal.onCancel?.()}>
        {modal.title && <h2 className="modal-title">{modal.title}</h2>}
        <form onSubmit={handleSubmit}>
          {modal.message && <p className="modal-message">{modal.message}</p>}
          {modal.type === 'prompt' && (
            <input
              type="text"
              className="modal-input"
              placeholder={modal.placeholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoFocus
            />
          )}
          <div className="modal-actions">
            {modal.onCancel && modal.type !== 'alert' && (
              <button type="button" className="btn" onClick={modal.onCancel}>
                {modal.cancelLabel}
              </button>
            )}
            <button type="submit" className={`btn ${modal.danger ? 'btn-reject' : 'btn-primary'}`} autoFocus={modal.type !== 'prompt'}>
              {modal.confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function useModal() {
  const ctx = useContext(ModalContext);
  if (!ctx) throw new Error('useModal must be used within ModalProvider');
  return ctx;
}
