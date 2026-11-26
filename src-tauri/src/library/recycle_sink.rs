//! Refuse permanent deletion if the shell cannot recycle an item, and capture
//! the per-file result (PerformOperations alone can report success for skips).
use ::windows::{
    core::{implement, Error, Ref, Result, HRESULT, PCWSTR},
    Win32::UI::Shell::{
        IFileOperationProgressSink, IFileOperationProgressSink_Impl, IShellItem,
        TSF_DELETE_RECYCLE_IF_POSSIBLE,
    },
};
use std::sync::{
    atomic::{AtomicI32, Ordering},
    Arc,
};

#[implement(IFileOperationProgressSink)]
pub(super) struct RecycleProgress {
    pub result: Arc<AtomicI32>,
}

#[allow(non_snake_case)]
impl IFileOperationProgressSink_Impl for RecycleProgress_Impl {
    fn PreDeleteItem(&self, flags: u32, _: Ref<'_, IShellItem>) -> Result<()> {
        require_recycling(flags)
    }
    fn PostDeleteItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        result: HRESULT,
        _: Ref<'_, IShellItem>,
    ) -> Result<()> {
        self.result.store(result.0, Ordering::Release);
        result.ok()
    }
    fn StartOperations(&self) -> Result<()> {
        Ok(())
    }
    fn FinishOperations(&self, _: HRESULT) -> Result<()> {
        Ok(())
    }
    fn PreRenameItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn PostRenameItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<'_, IShellItem>,
    ) -> Result<()> {
        Ok(())
    }
    fn PreMoveItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        _: Ref<'_, IShellItem>,
        _: &PCWSTR,
    ) -> Result<()> {
        Ok(())
    }
    fn PostMoveItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        _: Ref<'_, IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<'_, IShellItem>,
    ) -> Result<()> {
        Ok(())
    }
    fn PreCopyItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        _: Ref<'_, IShellItem>,
        _: &PCWSTR,
    ) -> Result<()> {
        Ok(())
    }
    fn PostCopyItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        _: Ref<'_, IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<'_, IShellItem>,
    ) -> Result<()> {
        Ok(())
    }
    fn PreNewItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn PostNewItem(
        &self,
        _: u32,
        _: Ref<'_, IShellItem>,
        _: &PCWSTR,
        _: &PCWSTR,
        _: u32,
        _: HRESULT,
        _: Ref<'_, IShellItem>,
    ) -> Result<()> {
        Ok(())
    }
    fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> {
        Ok(())
    }
    fn ResetTimer(&self) -> Result<()> {
        Ok(())
    }
    fn PauseTimer(&self) -> Result<()> {
        Ok(())
    }
    fn ResumeTimer(&self) -> Result<()> {
        Ok(())
    }
}

fn require_recycling(flags: u32) -> Result<()> {
    if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 {
        return Err(Error::new(
            HRESULT(0x80004004_u32 as i32),
            "This item cannot be recycled. Permanent deletion was cancelled.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_a_permanent_delete_from_the_shell() {
        assert!(require_recycling(0).is_err());
        assert!(require_recycling(TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32).is_ok());
    }
}
