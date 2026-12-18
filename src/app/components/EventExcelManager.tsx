import React, { useState, useEffect, useRef } from "react";
import axios from "axios";
import { CheckCircle, XCircle, Edit, Save, X, Trash, Bell, UploadCloud, Image as ImageIcon } from "lucide-react";
import { toast } from "sonner";

export default function EventExcelManager({
  eventBreakdown,
  registrations,
  onRefresh,
  API,
  isLoading,
  platformAuthors
}: {
  eventBreakdown: any;
  registrations: any[];
  onRefresh: () => void;
  API: string;
  isLoading?: boolean;
  platformAuthors?: any[];
}) {
  const [authors, setAuthors] = useState<any[]>([]);
  const [editingAuthorId, setEditingAuthorId] = useState<string | null>(null);
  const [bookToAddId, setBookToAddId] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [isReminding, setIsReminding] = useState(false);
  const [showAddParticipant, setShowAddParticipant] = useState(false);
  const [selectedAuthorId, setSelectedAuthorId] = useState("");
  const [selectedBooksForParticipant, setSelectedBooksForParticipant] = useState<number[]>([]);
  const [showRemoveParticipant, setShowRemoveParticipant] = useState(false);
  const [removeSelectedAuthorId, setRemoveSelectedAuthorId] = useState("");
  const [removeSelectedBooks, setRemoveSelectedBooks] = useState<number[]>([]);
  const [globalSold, setGlobalSold] = useState(eventBreakdown.aggSold || "");
  const [globalRevenue, setGlobalRevenue] = useState(eventBreakdown.aggRevenue || "");
  const [globalAuthors, setGlobalAuthors] = useState(eventBreakdown.aggAuthors || "");
  const [isSavingGlobals, setIsSavingGlobals] = useState(false);
  // Per-author in-flight tracking: Set of "authorId:action" strings
  const [loadingActions, setLoadingActions] = useState<Set<string>>(new Set());
  const clearedAuthorIdsRef = useRef<Set<number>>(new Set());

  // Admin Upload Payment Proof Modal State
  const [uploadModalAuthor, setUploadModalAuthor] = useState<any | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTxnId, setUploadTxnId] = useState("");
  const [uploadAmount, setUploadAmount] = useState("");
  const [uploadAutoConfirm, setUploadAutoConfirm] = useState(true);
  const [isUploadingProof, setIsUploadingProof] = useState(false);

  const startAction = (authorId: string, action: string) =>
    setLoadingActions(prev => new Set(prev).add(`${authorId}:${action}`));
  const endAction = (authorId: string, action: string) =>
    setLoadingActions(prev => { const next = new Set(prev); next.delete(`${authorId}:${action}`); return next; });
  const isActionLoading = (authorId: string, action: string) =>
    loadingActions.has(`${authorId}:${action}`);
  
  useEffect(() => {
    setGlobalSold(eventBreakdown.aggSold || "");
    setGlobalRevenue(eventBreakdown.aggRevenue || "");
    setGlobalAuthors(eventBreakdown.aggAuthors || "");
  }, [eventBreakdown]);
  
  const handleDeleteParticipant = async (authorId: string) => {
    if (!confirm("Are you sure you want to remove this participant?")) return;
    try {
      await axios.delete(`${API}/api/admin/events/${eventBreakdown.id}/author/${authorId}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      onRefresh();
    } catch (err) {
      console.error(err);
      alert("Failed to remove participant");
    }
  };

  const handleAddParticipant = async () => {
    if (!selectedAuthorId) return;
    setIsSaving(true);
    try {
      const author = platformAuthors.find((a: any) => a.id.toString() === selectedAuthorId);
      const booksToRegister = author?.books
        ?.filter((b: any) => selectedBooksForParticipant.includes(b.id))
        .map((b: any) => ({ bookId: b.id, listedStock: 0 })) || [];

      const payload = {
        eventId: eventBreakdown.id,
        authorId: selectedAuthorId,
        books: booksToRegister.length > 0 ? booksToRegister : [], // if empty, backend creates no books, frontend defaults to all
        optInStatus: "Registered",
        manualTotalSold: null,
        manualTotalRevenue: null,
        amountPaid: null
      };
      await axios.post(`${API}/api/admin/events/registration`, payload, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      alert("Participant added successfully");
      setShowAddParticipant(false);
      setSelectedAuthorId("");
      setSelectedBooksForParticipant([]);
      onRefresh();
    } catch (err) {
      console.error(err);
      alert("Failed to add participant");
    } finally {
      setIsSaving(false);
    }
  };

  const serializeEventBooksForSave = (booksList: any[]) =>
    (booksList || []).map((b: any) => {
      const actualCopies = b.actualSent !== undefined ? b.actualSent : (b.listedStock || 0);
      return {
        bookId: b.bookId || b.book?.id || b.id,
        listedStock: actualCopies,
        actualSent: actualCopies,
        soldStock: b.soldStock || 0,
        returnedStock: Math.max(0, actualCopies - (b.soldStock || 0)),
        overrideMrp: b.overrideMrp,
        manualDailySales: b.manualDailySales,
      };
    });

  const handleRemoveParticipant = async () => {
    if (!removeSelectedAuthorId) return;
    setIsSaving(true);
    try {
      const targetAuthor = authors.find(
        (a: any) => String(a.authorId) === String(removeSelectedAuthorId),
      );
      const authorBooks = targetAuthor?.books || [];
      const removeSet = new Set(removeSelectedBooks.map((id) => Number(id)));
      const remainingBooks = authorBooks.filter((b: any) => {
        const bId = Number(b.bookId || b.book?.id || b.id);
        return !removeSet.has(bId);
      });

      const token = localStorage.getItem("token");
      if (authorBooks.length > 0 && remainingBooks.length > 0) {
        await axios.post(
          `${API}/api/admin/events/registration`,
          {
            eventId: eventBreakdown.id,
            authorId: removeSelectedAuthorId,
            syncBooks: true,
            books: serializeEventBooksForSave(remainingBooks),
            optInStatus: targetAuthor?.optInStatus || "Registered",
            amountPaid:
              targetAuthor?.amountPaid !== undefined && targetAuthor?.amountPaid !== ""
                ? targetAuthor.amountPaid
                : null,
            manualTotalSold: null,
            manualTotalRevenue: null,
          },
          { headers: { Authorization: `Bearer ${token}` } },
        );
        clearedAuthorIdsRef.current.delete(Number(removeSelectedAuthorId));
      } else {
        await axios.delete(`${API}/api/admin/events/registration`, {
          headers: { Authorization: `Bearer ${token}` },
          data: {
            eventId: eventBreakdown.id,
            authorId: removeSelectedAuthorId,
            books: removeSelectedBooks,
          },
        });
      }

      toast.success(
        remainingBooks.length > 0
          ? "Selected book(s) removed from event"
          : "Participant removed successfully",
      );
      setShowRemoveParticipant(false);
      setRemoveSelectedAuthorId("");
      setRemoveSelectedBooks([]);
      setEditingAuthorId(null);
      await Promise.resolve(onRefresh());
    } catch (err) {
      console.error(err);
      toast.error("Failed to remove selected titles");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveGlobals = async () => {
    setIsSavingGlobals(true);
    try {
      const fd = new FormData();
      fd.append("aggSold", globalSold.toString());
      fd.append("aggRevenue", globalRevenue.toString());
      fd.append("aggAuthors", globalAuthors.toString());
      
      await axios.put(`${API}/api/admin/events/${eventBreakdown.id}`, fd, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      alert("Global overrides saved successfully");
      onRefresh();
    } catch (err) {
      console.error(err);
      alert("Failed to save global overrides");
    } finally {
      setIsSavingGlobals(false);
    }
  };

  // Generate date columns
  const durationMatch = eventBreakdown.duration ? String(eventBreakdown.duration).match(/(\d+)\s*(days?)/i) : null;
  const duration = durationMatch ? parseInt(durationMatch[1]) : (eventBreakdown.durationDays || 1);
  const startDate = new Date(eventBreakdown.date || eventBreakdown.startDate);
  const dayColumns = [];
  if (duration > 1) {
    for (let i = 0; i < duration; i++) {
      const d = new Date(startDate);
      d.setDate(d.getDate() + i);
      dayColumns.push({
        label: `Day-${i + 1}`,
        dateStr: isNaN(d.getTime()) ? `Day ${i + 1}` : d.toDateString()
      });
    }
  }

  useEffect(() => {
    clearedAuthorIdsRef.current.clear();
  }, [eventBreakdown?.id]);

  useEffect(() => {
    // Do not wipe unsaved inline edits/deletions while Admin is actively editing an author row
    if (editingAuthorId !== null) return;
    // Process registrations into a mutable state, filtering out those who declined
    const processed = registrations
      .filter((reg: any) => reg.optInStatus !== "Declined" && reg.optInStatus !== "Rejected")
      .map((reg: any) => {
        let books = reg.books && reg.books.length > 0 ? [...reg.books] : [];
      
      // If no books are listed yet (and admin hasn't explicitly cleared them), populate from platform profile by default
      const isBooksCleared = Boolean(reg.manualDailySales?._booksCleared) || clearedAuthorIdsRef.current.has(Number(reg.authorId));
      if (books.length === 0 && !isBooksCleared && platformAuthors) {
        const pAuthor = platformAuthors.find(a => a.id === reg.authorId);
        if (pAuthor && pAuthor.books && pAuthor.books.length > 0) {
          books = pAuthor.books
            .filter((b: any) => !b.isArchived)
            .map((b: any) => ({
              book: b,
              bookId: b.id,
              title: b.title || "Unknown",
              mrp: b.mrp,
              overrideMrp: b.mrp,
              listedStock: 0,
              soldStock: 0,
              actualSent: 0,
              returnedStock: 0,
              manualDailySales: {}
            }));
        }
      } else {
        // Deep copy manualDailySales to allow editing for existing books
        books = books.map((b: any) => {
          const sales = b.manualDailySales ? JSON.parse(JSON.stringify(b.manualDailySales)) : {};
          const currentListed = b.listedStock !== undefined ? b.listedStock : 0;
          const currentSent = b.actualSent !== undefined ? b.actualSent : currentListed;
          const suggested = sales?._meta?.suggestedCopies !== undefined
            ? sales._meta.suggestedCopies
            : (b.suggestedCopies !== undefined ? b.suggestedCopies : (currentListed || 10));

          if (!sales._meta) sales._meta = {};
          if (sales._meta.suggestedCopies === undefined) {
            sales._meta.suggestedCopies = suggested;
          }

          return {
            ...b,
            suggestedCopies: suggested,
            manualDailySales: sales,
            listedStock: currentSent,
            actualSent: currentSent
          };
        });
      }

      return {
        ...reg,
        authorName: reg.author?.name || reg.name || "Unknown",
        books
      };
    });
    
      setAuthors(processed);
    }, [registrations, platformAuthors, editingAuthorId]);

  const handleCellChange = (authorId: string, bookIdx: number, dateStr: string, value: string) => {
    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      
      const author = { ...next[aIdx] };
      const book = { ...author.books[bookIdx] };
      
      const val = value ? parseInt(value) || 0 : undefined;
      const mrpToUse = parseFloat(book.overrideMrp) || parseFloat(book.mrp) || parseFloat(book.book?.mrp) || 0;
      
      book.manualDailySales = { ...book.manualDailySales };
      book.manualDailySales[dateStr] = { 
        ...(book.manualDailySales[dateStr] || {}), 
        sold: val, 
        revenue: val !== undefined ? val * mrpToUse : undefined 
      };

      // Recalculate total sold
      let bookTotalSold = 0;
      Object.values(book.manualDailySales).forEach((d: any) => {
        bookTotalSold += (d.sold || 0);
      });
      
      book.soldStock = bookTotalSold;
      author.books[bookIdx] = book;
      next[aIdx] = author;
      return next;
    });
  };

  const handleActualSentChange = (authorId: string, bookIdx: number, value: string) => {
    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      const author = { ...next[aIdx] };
      const val = value === "" ? 0 : parseInt(value) || 0;
      author.books[bookIdx] = { 
        ...author.books[bookIdx], 
        actualSent: val,
        listedStock: val 
      };
      next[aIdx] = author;
      return next;
    });
  };
  const handleMrpChange = (authorId: string, bookIdx: number, value: string) => {
    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      const author = { ...next[aIdx] };
      const book = { ...author.books[bookIdx] };
      
      const newMrp = value === "" ? "" : parseFloat(value);
      book.overrideMrp = newMrp;
      
      if (book.manualDailySales) {
        const mrpToUse = newMrp || parseFloat(book.mrp) || parseFloat(book.book?.mrp) || 0;
        book.manualDailySales = { ...book.manualDailySales };
        Object.keys(book.manualDailySales).forEach(dateStr => {
          if (book.manualDailySales[dateStr].sold !== undefined) {
            book.manualDailySales[dateStr].revenue = book.manualDailySales[dateStr].sold * mrpToUse;
          }
        });
      }
      
      author.books[bookIdx] = book;
      next[aIdx] = author;
      return next;
    });
  };

  const handleAmountPaidChange = (authorId: string, value: string) => {
    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      next[aIdx] = { ...next[aIdx], amountPaid: value === "" ? null : parseFloat(value) || 0 };
      return next;
    });
  };

  const handleSoldStockChange = (authorId: string, bookIdx: number, value: string) => {
    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      const author = { ...next[aIdx] };
      const book = { ...author.books[bookIdx] };
      book.soldStock = value === "" ? 0 : parseInt(value) || 0;
      author.books[bookIdx] = book;
      next[aIdx] = author;
      return next;
    });
  };

  const getAuthorCandidateBooks = (author: any) => {
    const profileAuthor = platformAuthors?.find((a: any) => Number(a.id) === Number(author.authorId));
    const combined = [
      ...(author.author?.books || []),
      ...(profileAuthor?.books || [])
    ];
    const seen = new Set<number>();
    const existingIds = new Set<number>(
      (author.books || [])
        .map((b: any) => Number(b.bookId || b.book?.id || b.id))
        .filter((id: number) => !isNaN(id))
    );
    return combined.filter((b: any) => {
      const id = Number(b?.id);
      if (!id || b.isArchived || seen.has(id) || existingIds.has(id)) return false;
      seen.add(id);
      return true;
    });
  };

  const handleAddBookToAuthor = (authorId: string, bookIdStr: string) => {
    const targetBookId = parseInt(bookIdStr);
    if (!targetBookId || isNaN(targetBookId)) return;

    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      const author = { ...next[aIdx] };
      const candidates = getAuthorCandidateBooks(author);
      const bookObj = candidates.find((b: any) => Number(b.id) === targetBookId);
      if (!bookObj) return prev;

      const newEntry = {
        book: bookObj,
        bookId: bookObj.id,
        title: bookObj.title || "Unknown",
        mrp: bookObj.mrp,
        overrideMrp: bookObj.mrp,
        listedStock: 0,
        actualSent: 0,
        soldStock: 0,
        returnedStock: 0,
        suggestedCopies: 10,
        manualDailySales: { _meta: { suggestedCopies: 10 } }
      };

      author.books = [...(author.books || []), newEntry];
      next[aIdx] = author;
      return next;
    });
    setBookToAddId("");
  };

  const handleRemoveBookFromAuthor = (authorId: string, bookIdx: number) => {
    const currentAuthor = authors.find(a => a.authorId === authorId);
    const targetBook = currentAuthor?.books?.[bookIdx];
    const bookTitle = targetBook?.title || targetBook?.book?.title || "this title";
    if ((targetBook?.soldStock || 0) > 0) {
      if (!confirm(`"${bookTitle}" has ${targetBook.soldStock} sold copies recorded. Remove it from this event anyway?`)) {
        return;
      }
    }

    setAuthors(prev => {
      const next = [...prev];
      const aIdx = next.findIndex(a => a.authorId === authorId);
      if (aIdx === -1) return prev;
      const author = { ...next[aIdx] };
      author.books = (author.books || []).filter((_: any, i: number) => i !== bookIdx);
      next[aIdx] = author;
      return next;
    });
  };

  const saveAuthorData = async (authorId: string) => {
    setIsSaving(true);
    try {
      const author = authors.find(a => a.authorId === authorId);
      if (!author) return;

      let booksToSave = [...(author.books || [])];
      if (bookToAddId) {
        const pendingId = parseInt(bookToAddId);
        const pendingBook = !isNaN(pendingId)
          ? getAuthorCandidateBooks(author).find((b: any) => Number(b.id) === pendingId)
          : null;
        if (pendingBook) {
          booksToSave.push({
            book: pendingBook,
            bookId: pendingBook.id,
            title: pendingBook.title || "Unknown",
            mrp: pendingBook.mrp,
            overrideMrp: pendingBook.mrp,
            listedStock: 0,
            actualSent: 0,
            soldStock: 0,
            returnedStock: 0,
            suggestedCopies: 10,
            manualDailySales: { _meta: { suggestedCopies: 10 } }
          });
        }
      }

      const payload = {
        eventId: eventBreakdown.id,
        authorId: authorId,
        syncBooks: true,
        books: serializeEventBooksForSave(booksToSave),
        optInStatus: author.optInStatus || "Pending",
        amountPaid: author.amountPaid !== undefined && author.amountPaid !== "" ? author.amountPaid : null,
        manualTotalSold: null,
        manualTotalRevenue: null
      };
      
      await axios.post(`${API}/api/admin/events/registration`, payload, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });

      if (booksToSave.length === 0) {
        clearedAuthorIdsRef.current.add(Number(authorId));
      } else {
        clearedAuthorIdsRef.current.delete(Number(authorId));
      }

      await Promise.resolve(onRefresh());
      setEditingAuthorId(null);
      setBookToAddId("");
      toast.success("Author data saved successfully");
    } catch (err) {
      console.error(err);
      toast.error("Failed to save author data");
    } finally {
      setIsSaving(false);
    }
  };

  const handleApprove = async (authorId: string) => {
    if (isActionLoading(authorId, 'approve')) return;
    startAction(authorId, 'approve');
    try {
      await axios.post(`${API}/api/admin/events/${eventBreakdown.id}/author/${authorId}/approve`, {}, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      toast.success("Author approved!");
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error("Failed to approve author.");
    } finally {
      endAction(authorId, 'approve');
    }
  };

  const handleReject = async (authorId: string) => {
    if (isActionLoading(authorId, 'reject')) return;
    const reason = prompt("Enter reason for rejection (optional):");
    if (reason === null) return;
    startAction(authorId, 'reject');
    try {
      await axios.post(`${API}/api/admin/events/${eventBreakdown.id}/author/${authorId}/reject`, { reason }, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      toast.success("Author rejected.");
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error("Failed to reject author.");
    } finally {
      endAction(authorId, 'reject');
    }
  };

  const handleVerifyPayment = async (authorId: string) => {
    if (isActionLoading(authorId, 'verify')) return;
    startAction(authorId, 'verify');
    try {
      await axios.post(`${API}/api/admin/events/${eventBreakdown.id}/author/${authorId}/verify-payment`, {}, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      toast.success("Payment verified! Status updated to Registered.");
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error("Failed to verify payment.");
    } finally {
      endAction(authorId, 'verify');
    }
  };

  const handleRejectPayment = async (authorId: string) => {
    if (isActionLoading(authorId, 'rejectpay')) return;
    if (!window.confirm("Are you sure you want to reject this payment? The author will be notified to re-upload.")) return;
    startAction(authorId, 'rejectpay');
    try {
      await axios.post(`${API}/api/admin/events/${eventBreakdown.id}/author/${authorId}/reject-payment`, {}, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      toast.success("Payment rejected. The author has been notified.");
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error("Failed to reject payment.");
    } finally {
      endAction(authorId, 'rejectpay');
    }
  };

  const openUploadModal = (author: any) => {
    const paymentInfo = getAuthorPaymentInfo(author);
    const defaultFee =
      eventBreakdown?.feeType === "Per Title"
        ? (eventBreakdown?.registrationFee || 0) * (author.books?.length || 1)
        : (eventBreakdown?.registrationFee || 0);
    setUploadModalAuthor(author);
    setUploadFile(null);
    setUploadTxnId(author.transactionId || `ADMIN-${Date.now().toString().slice(-6)}`);
    setUploadAmount(
      author.amountPaid !== null && author.amountPaid !== undefined && author.amountPaid !== ""
        ? author.amountPaid.toString()
        : paymentInfo.amountPaid > 0
        ? paymentInfo.amountPaid.toString()
        : defaultFee.toString()
    );
    setUploadAutoConfirm(true);
  };

  const handleUploadProofSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadModalAuthor) return;
    setIsUploadingProof(true);
    try {
      const fd = new FormData();
      if (uploadFile) {
        fd.append("paymentScreenshot", uploadFile);
      }
      fd.append("transactionId", uploadTxnId || "ADMIN-RECORDED");
      fd.append("amountPaid", uploadAmount || "0");
      fd.append("paymentStatus", uploadAutoConfirm ? "Paid" : "Pending Verification");
      fd.append("optInStatus", "Registered");

      await axios.post(
        `${API}/api/admin/events/${eventBreakdown.id}/author/${uploadModalAuthor.authorId}/upload-payment`,
        fd,
        { headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } }
      );

      toast.success(`Payment recorded & verified for ${uploadModalAuthor.authorName}`);
      setUploadModalAuthor(null);
      setUploadFile(null);
      onRefresh();
    } catch (err: any) {
      console.error(err);
      toast.error(err.response?.data?.error || "Failed to upload payment proof");
    } finally {
      setIsUploadingProof(false);
    }
  };

  const saveAllAuthorsData = async () => {
    setIsSaving(true);
    try {
      const token = localStorage.getItem("token");
      const batchSize = 5;
      for (let i = 0; i < authors.length; i += batchSize) {
        const batch = authors.slice(i, i + batchSize);
        await Promise.all(
          batch.map((author) => {
            const payload = {
              eventId: eventBreakdown.id,
              authorId: author.authorId,
              syncBooks: true,
              books: serializeEventBooksForSave(author.books),
              optInStatus: author.optInStatus || "Pending",
              amountPaid: author.amountPaid !== undefined && author.amountPaid !== "" ? author.amountPaid : null,
              manualTotalSold: null,
              manualTotalRevenue: null
            };
            if (author.books.length === 0) {
              clearedAuthorIdsRef.current.add(Number(author.authorId));
            } else {
              clearedAuthorIdsRef.current.delete(Number(author.authorId));
            }
            return axios.post(`${API}/api/admin/events/registration`, payload, {
              headers: { Authorization: `Bearer ${token}` }
            });
          })
        );
      }
      await Promise.resolve(onRefresh());
      setEditingAuthorId(null);
      setBookToAddId("");
      toast.success("All changes saved successfully");
    } catch (err) {
      console.error(err);
      toast.error("Failed to save changes");
    } finally {
      setIsSaving(false);
    }
  };

  const isAuthorFeeExempt = (author: any) => {
    if (author?.isFeeExempt || author?.feeWaived) return true;
    if (eventBreakdown?.isFeeExempt) return true;
    const exemptList = eventBreakdown?.exemptAuthorIds;
    if (exemptList) {
      try {
        const list = Array.isArray(exemptList)
          ? exemptList
          : typeof exemptList === "string"
          ? JSON.parse(exemptList || "[]")
          : [];
        const aid = Number(author?.authorId || author?.id || author?.author?.id);
        if (list.map(Number).includes(aid)) return true;
      } catch (e) {
        console.error(e);
      }
    }
    return false;
  };

  const getAuthorPaymentInfo = (author: any) => {
    const isExempt = isAuthorFeeExempt(author);
    if (isExempt) {
      return {
        isExempt: true,
        isVerified: false,
        amountPaid: 0,
        displayStr: "₹0"
      };
    }

    const isVerified = author.paymentStatus === "Paid" || author.paymentStatus === "Confirmed";
    let amount = 0;
    if (author.amountPaid !== null && author.amountPaid !== undefined && author.amountPaid !== "" && !isNaN(parseFloat(author.amountPaid))) {
      amount = parseFloat(author.amountPaid);
    } else if (eventBreakdown?.registrationFee) {
      amount = eventBreakdown.feeType === "Per Title"
        ? (eventBreakdown.registrationFee || 0) * (author.books?.length || 0)
        : (eventBreakdown.registrationFee || 0);
    }

    if (isVerified) {
      return {
        isExempt: false,
        isVerified: true,
        amountPaid: amount,
        displayStr: `₹${amount}`
      };
    }

    return {
      isExempt: false,
      isVerified: false,
      amountPaid: 0,
      displayStr: amount > 0 ? `₹${amount}` : "₹0"
    };
  };

  let totalSold = 0;
  let totalRevenue = 0;
  let totalAmountPaid = 0;
  authors.forEach(author => {
    const paymentInfo = getAuthorPaymentInfo(author);
    if (!paymentInfo.isExempt && paymentInfo.isVerified && !isNaN(paymentInfo.amountPaid)) {
      totalAmountPaid += paymentInfo.amountPaid;
    }

    if (author.books) {
      author.books.forEach((book: any) => {
        const mrp = parseFloat(book.overrideMrp) || parseFloat(book.mrp) || parseFloat(book.book?.mrp) || 0;
        const sold = parseInt(book.soldStock) || 0;
        totalSold += sold;
        totalRevenue += (sold * mrp);
      });
    }
  });

  const unpaidApprovedAuthors = authors.filter(author => {
    const paymentInfo = getAuthorPaymentInfo(author);
    const isApproved = author.optInStatus === 'Approved' || author.optInStatus === 'Registered';
    return isApproved && !paymentInfo.isExempt && !paymentInfo.isVerified && !author.paymentScreenshot && (eventBreakdown?.registrationFee > 0);
  });

  const handleRemindUnpaidAuthors = async () => {
    if (unpaidApprovedAuthors.length === 0) {
      toast.info("No approved unpaid authors to remind.");
      return;
    }
    if (!confirm(`Send payment reminder emails (with QR Code & UPI details) to all ${unpaidApprovedAuthors.length} unpaid authors?`)) return;

    setIsReminding(true);
    try {
      const res = await axios.post(`${API}/api/admin/events/${eventBreakdown.id}/remind-unpaid`, {}, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      toast.success(res.data.message || `Payment reminders sent!`);
    } catch (err: any) {
      toast.error(err.response?.data?.error || "Failed to send reminders");
    } finally {
      setIsReminding(false);
    }
  };

  const handleRemindSingleAuthor = async (authorId: string, authorName: string) => {
    if (isActionLoading(authorId, 'remind')) return;
    startAction(authorId, 'remind');
    try {
      await axios.post(`${API}/api/admin/events/${eventBreakdown.id}/author/${authorId}/remind-payment`, {}, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
      });
      toast.success(`Payment reminder sent to ${authorName}!`);
    } catch (err: any) {
      toast.error(err.response?.data?.error || "Failed to send reminder");
    } finally {
      endAction(authorId, 'remind');
    }
  };

  return (
    <>
      <div className="flex flex-col mt-8 border-[1.5px] border-black shadow-sm overflow-hidden bg-white">
      <div className="flex justify-between items-center bg-[#00D8F5] p-2 border-b-[1.5px] border-black font-bold">
        <h2 className="text-black uppercase text-[13px] m-0">
          LIST OF BOOKS FOR {eventBreakdown.name} ({startDate.toLocaleDateString()}) - {registrations.length} REGISTERED AUTHORS
        </h2>
        <div className="flex gap-2 items-center">
          {eventBreakdown?.registrationFee > 0 && (
            <button 
              onClick={handleRemindUnpaidAuthors}
              disabled={isReminding || unpaidApprovedAuthors.length === 0}
              className="bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 text-xs font-bold uppercase tracking-widest border-[1.5px] border-black disabled:opacity-50 flex items-center gap-1 shadow-sm transition-all"
              title="Send payment reminder email with UPI & QR code to all unpaid approved authors"
            >
              <Bell size={12} /> {isReminding ? "SENDING..." : `REMIND UNPAID (${unpaidApprovedAuthors.length})`}
            </button>
          )}
          <div className="flex items-center gap-2 relative">
            {showAddParticipant ? (
              <div className="flex flex-col gap-2 relative bg-white border border-black p-2 rounded w-64 z-50">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Add Participant</span>
                  <button onClick={() => setShowAddParticipant(false)} className="text-red-500 font-bold hover:text-red-700">✕</button>
                </div>
                <select 
                  className="dash-input text-xs w-full"
                  value={selectedAuthorId}
                  onChange={(e) => {
                    setSelectedAuthorId(e.target.value);
                    const author = platformAuthors?.find(a => a.id.toString() === e.target.value);
                    if (author && author.books) {
                      setSelectedBooksForParticipant(author.books.map((b:any) => b.id));
                    } else {
                      setSelectedBooksForParticipant([]);
                    }
                  }}
                >
                  <option value="">-- Select Author --</option>
                  {platformAuthors?.map((a: any) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
                {selectedAuthorId && (
                  <div className="flex flex-col gap-1 max-h-40 overflow-y-auto border border-gray-200 p-1">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500 mb-1 block">Include Books</span>
                    {platformAuthors?.find((a: any) => a.id.toString() === selectedAuthorId)?.books?.map((book: any) => (
                      <label key={book.id} className="flex items-center gap-2 text-[11px] cursor-pointer">
                        <input 
                          type="checkbox" 
                          className="accent-black w-3 h-3"
                          checked={selectedBooksForParticipant.includes(book.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedBooksForParticipant(prev => [...prev, book.id]);
                            } else {
                              setSelectedBooksForParticipant(prev => prev.filter(id => id !== book.id));
                            }
                          }}
                        />
                        <span className="truncate max-w-[200px]" title={book.title}>{book.title}</span>
                      </label>
                    ))}
                    {platformAuthors?.find((a: any) => a.id.toString() === selectedAuthorId)?.books?.length === 0 && (
                      <span className="text-[11px] text-red-500 italic">This author has no listed books.</span>
                    )}
                  </div>
                )}
                <button 
                  onClick={handleAddParticipant}
                  disabled={isSaving || !selectedAuthorId || selectedBooksForParticipant.length === 0}
                  className="bg-black text-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed mt-1"
                >
                  {isSaving ? "Adding..." : "Confirm Add"}
                </button>
              </div>
            ) : showRemoveParticipant ? (
              <div className="flex flex-col gap-2 relative bg-white border border-black p-2 rounded w-64 z-50">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Remove Participant</span>
                  <button onClick={() => setShowRemoveParticipant(false)} className="text-red-500 font-bold hover:text-red-700">✕</button>
                </div>
                <select 
                  className="dash-input text-xs w-full"
                  value={removeSelectedAuthorId}
                  onChange={(e) => {
                    setRemoveSelectedAuthorId(e.target.value);
                    const author = authors.find(a => a.authorId.toString() === e.target.value);
                    if (author && author.books) {
                      setRemoveSelectedBooks(author.books.map((b:any) => b.bookId || b.book?.id));
                    } else {
                      setRemoveSelectedBooks([]);
                    }
                  }}
                >
                  <option value="">-- Select Author --</option>
                  {authors.map((a: any) => (
                    <option key={a.authorId} value={a.authorId}>{a.authorName}</option>
                  ))}
                </select>
                {removeSelectedAuthorId && (
                  <div className="flex flex-col gap-1 max-h-40 overflow-y-auto border border-gray-200 p-1">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500 mb-1 block">Books to Remove</span>
                    {authors.find((a: any) => a.authorId.toString() === removeSelectedAuthorId)?.books?.map((book: any) => (
                      <label key={book.bookId || book.book?.id} className="flex items-center gap-2 text-[11px] cursor-pointer">
                        <input 
                          type="checkbox" 
                          className="accent-black w-3 h-3"
                          checked={removeSelectedBooks.includes(book.bookId || book.book?.id)}
                          onChange={(e) => {
                            const bId = book.bookId || book.book?.id;
                            if (e.target.checked) {
                              setRemoveSelectedBooks(prev => [...prev, bId]);
                            } else {
                              setRemoveSelectedBooks(prev => prev.filter(id => id !== bId));
                            }
                          }}
                        />
                        <span className="truncate max-w-[200px]" title={book.title || book.book?.title}>{book.title || book.book?.title}</span>
                      </label>
                    ))}
                    {authors.find((a: any) => a.authorId.toString() === removeSelectedAuthorId)?.books?.length === 0 && (
                      <span className="text-[11px] text-red-500 italic">No books listed. Removing will remove author.</span>
                    )}
                  </div>
                )}
                <button 
                  onClick={handleRemoveParticipant}
                  disabled={isSaving || !removeSelectedAuthorId || ((authors.find((a: any) => a.authorId.toString() === removeSelectedAuthorId)?.books?.length || 0) > 0 && removeSelectedBooks.length === 0)}
                  className="bg-red-600 text-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed mt-1"
                >
                  {isSaving ? "Removing..." : "Confirm Remove"}
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button onClick={() => setShowRemoveParticipant(true)} className="bg-white text-black px-4 py-1.5 text-xs font-bold uppercase tracking-widest border-[1.5px] border-black hover:bg-gray-100">
                  - REMOVE PARTICIPANT
                </button>
                <button onClick={() => setShowAddParticipant(true)} className="bg-white text-black px-4 py-1.5 text-xs font-bold uppercase tracking-widest border-[1.5px] border-black hover:bg-gray-100">
                  + ADD PARTICIPANT
                </button>
              </div>
            )}
          </div>
          <button 
            onClick={saveAllAuthorsData}
          disabled={isSaving}
          className="bg-black text-white px-4 py-1.5 text-xs font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50"
        >
          {isSaving ? "SAVING..." : "SAVE ALL CHANGES"}
          </button>
        </div>
      </div>
      
      <div className="overflow-x-auto">
        <table className="w-full text-[12px] font-sans border-collapse whitespace-nowrap">
          <thead>
            <tr>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-10">S.No</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-48 text-left px-2">Book Title</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-20">Amount<br/>Paid</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-16">MRP</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-32 text-left px-2">Author Name</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-24">Suggested<br/>Number of<br/>Copies</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-24">Actual<br/>Number of<br/>Copies</th>
              {dayColumns.length > 0 && (
                <th colSpan={dayColumns.length} className="border-[1.5px] border-black bg-[#FFE600] p-1 text-center">
                  Sales Record
                </th>
              )}
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-20">Total<br/>Number of<br/>Books Sold</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-20">Revenue</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-24">Status</th>
              <th rowSpan={2} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-24">Actions</th>
            </tr>
            {dayColumns.length > 0 && (
              <tr>
                {dayColumns.map(dc => (
                  <th key={dc.label} className="border-[1.5px] border-black bg-[#FFE600] p-1 w-16">{dc.label}</th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={12 + dayColumns.length} className="p-4 border-[1.5px] border-black bg-white">
                  <div className="flex flex-col gap-3">
                    {[1, 2, 3, 4, 5].map(i => (
                      <div key={i} className="h-10 w-full bg-gray-200 animate-pulse rounded"></div>
                    ))}
                  </div>
                </td>
              </tr>
            ) : authors.length === 0 ? (
              <tr>
                <td colSpan={12 + dayColumns.length} className="p-4 text-center text-gray-500 italic border-[1.5px] border-black">
                  No authors registered for this event.
                </td>
              </tr>
            ) : (
              authors.map((author, aIdx) => {
                const isEditing = editingAuthorId === author.authorId;
                const paymentInfo = getAuthorPaymentInfo(author);
                const isExempt = paymentInfo.isExempt;
                
                if (!author.books || author.books.length === 0) {
                  const candidateBooks = isEditing ? getAuthorCandidateBooks(author) : [];
                  return (
                    <tr key={author.authorId} className="hover:bg-gray-50 transition-all bg-gray-100/50">
                      <td className="border-[1.5px] border-black text-black font-bold text-center p-1">{aIdx + 1}</td>
                      <td className="border-[1.5px] border-black text-gray-500 p-1 px-2 text-center">
                        {isEditing ? (
                          candidateBooks.length > 0 ? (
                            <div className="flex items-center gap-1">
                              <select
                                className="border border-gray-400 rounded px-1.5 py-1 text-[11px] text-black bg-white max-w-[160px]"
                                value={bookToAddId}
                                onChange={(e) => setBookToAddId(e.target.value)}
                              >
                                <option value="">+ Add book title...</option>
                                {candidateBooks.map((cb: any) => (
                                  <option key={cb.id} value={cb.id}>
                                    {cb.title} (₹{cb.mrp ?? 0})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!bookToAddId}
                                onClick={() => handleAddBookToAuthor(author.authorId, bookToAddId)}
                                className="bg-indigo-600 text-white px-2 py-1 rounded text-[10px] font-bold hover:bg-indigo-700 disabled:opacity-40"
                              >
                                Add
                              </button>
                            </div>
                          ) : (
                            <span className="italic text-[11px] text-gray-400">No more titles available</span>
                          )
                        ) : (
                          <span className="italic text-gray-400">No books listed</span>
                        )}
                      </td>
                      <td className="border-[1.5px] border-black bg-green-400 text-black font-bold text-center p-1">
                          {isEditing ? (
                            <input
                              type="number"
                              className="w-full h-full p-1 bg-transparent border-none text-center outline-none font-bold text-black"
                              value={author.amountPaid !== null && author.amountPaid !== undefined ? author.amountPaid : (isExempt ? 0 : (paymentInfo.isVerified ? paymentInfo.amountPaid : ""))}
                              onChange={(e) => handleAmountPaidChange(author.authorId, e.target.value)}
                              placeholder="0"
                            />
                          ) : (
                            <div className="flex flex-col items-center justify-center">
                              <span>{paymentInfo.displayStr}</span>
                              {isExempt && (
                                <span className="text-[8px] font-bold text-purple-800 uppercase tracking-wider block">
                                  (Waived)
                                </span>
                              )}
                            </div>
                          )}
                      </td>
                      <td className="border-[1.5px] border-black text-gray-400 italic p-1 px-2 text-center">
                        N/A
                      </td>
                      <td className="border-[1.5px] border-black bg-[#00ffff] text-black font-bold p-1 px-2 truncate max-w-[150px]">
                        {author.authorName}
                      </td>
                      <td className="border-[1.5px] border-black text-gray-400 p-1" colSpan={4 + dayColumns.length}></td>
                      <td className="border-[1.5px] border-black bg-white text-center p-1 font-bold">
                        {isExempt ? (
                          <span className="px-2 py-0.5 text-[9px] rounded-full text-purple-900 bg-purple-200 whitespace-nowrap font-bold">
                            Exempt (₹0)
                          </span>
                        ) : author.optInStatus === 'Rejected' ? (
                          <span className="px-2 py-0.5 text-[9px] rounded-full text-red-900 bg-red-300 whitespace-nowrap font-bold">
                            Rejected
                          </span>
                        ) : (author.optInStatus === 'Pending Approval' || author.optInStatus === 'Pending') ? (
                          <span className="px-2 py-0.5 text-[9px] rounded-full text-yellow-900 bg-yellow-300 animate-pulse whitespace-nowrap font-bold">
                            Pending Approval
                          </span>
                        ) : (eventBreakdown?.registrationFee > 0 && author.paymentStatus !== 'Paid' && author.paymentStatus !== 'Confirmed') ? (
                          author.paymentScreenshot ? (
                            <span className="text-yellow-600 animate-pulse uppercase tracking-widest text-[9px] font-bold">Verify Payment</span>
                          ) : (
                            <span className="text-yellow-600 animate-pulse uppercase tracking-widest text-[9px] font-bold">Pending Payment</span>
                          )
                        ) : (
                          <span className="px-2 py-0.5 text-[9px] rounded-full text-green-900 bg-green-300 whitespace-nowrap font-bold">
                            {author.optInStatus || "Registered"}
                          </span>
                        )}
                      </td>
                      <td className="border-[1.5px] border-black bg-white p-1 text-center">
                        {isEditing ? (
                            <div className="flex flex-col gap-1 px-1">
                              <button 
                                onClick={() => saveAuthorData(author.authorId)}
                                disabled={isSaving}
                                className="bg-emerald-600 text-white flex items-center justify-center gap-1 py-1 px-2 rounded shadow text-[9px] font-bold hover:bg-emerald-700 disabled:opacity-50 w-full"
                              >
                                <Save className="w-3 h-3" /> Save
                              </button>
                              <button 
                                onClick={() => {
                                  setEditingAuthorId(null);
                                  onRefresh();
                                }}
                                disabled={isSaving}
                                className="bg-red-500 text-white flex items-center justify-center gap-1 py-1 px-2 rounded shadow text-[9px] font-bold hover:bg-red-600 disabled:opacity-50 w-full"
                              >
                                <X className="w-3 h-3" /> Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1 w-full">
                              <button 
                                onClick={() => {
                                  setEditingAuthorId(author.authorId);
                                  setBookToAddId("");
                                }}
                                className="bg-indigo-600 text-white flex items-center justify-center gap-1 py-1.5 px-3 rounded shadow text-[10px] font-bold hover:bg-indigo-700 w-full"
                              >
                                <Edit className="w-3 h-3" /> Edit
                              </button>
                              <button 
                                onClick={() => handleDeleteParticipant(author.authorId)}
                                className="bg-red-600 hover:bg-red-700 text-white px-3 py-1 rounded text-[10px] font-bold shadow-sm transition-colors flex items-center gap-1 w-full justify-center"
                              >
                                <Trash size={12} /> Remove
                              </button>
                              <div className="flex flex-col gap-1 mt-2">
                                {author.paymentScreenshot && (
                                  <a href={`${import.meta.env.VITE_API_URL || "http://localhost:3001"}${author.paymentScreenshot}`} target="_blank" rel="noopener noreferrer" className="text-[11px] text-blue-600 underline font-semibold text-center block mb-1 hover:text-blue-800">
                                    View Payment Proof
                                  </a>
                                )}
                                {author.transactionId && (
                                  <div className="text-[10px] text-gray-500 font-medium text-center truncate mb-1">
                                    Txn ID: {author.transactionId}
                                  </div>
                                )}
                                {(author.optInStatus === "Pending Approval" || author.optInStatus === "Pending") && (
                                  <div className="flex gap-1 w-full">
                                    <button
                                      onClick={() => handleApprove(author.authorId)}
                                      disabled={isActionLoading(author.authorId, 'approve')}
                                      className="bg-green-600 text-white w-full py-1 text-[9px] font-bold rounded hover:bg-green-700 disabled:opacity-60 disabled:cursor-not-allowed"
                                    >{isActionLoading(author.authorId, 'approve') ? '...' : '✓ Approve'}</button>
                                    <button
                                      onClick={() => handleReject(author.authorId)}
                                      disabled={isActionLoading(author.authorId, 'reject')}
                                      className="bg-red-600 text-white w-full py-1 text-[9px] font-bold rounded hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
                                    >{isActionLoading(author.authorId, 'reject') ? '...' : '✗ Reject'}</button>
                                  </div>
                                )}
                                {author.paymentScreenshot && author.paymentStatus !== 'Paid' && (
                                  <div className="flex gap-1 mt-1 w-full">
                                    <button
                                      onClick={() => handleVerifyPayment(author.authorId)}
                                      disabled={isActionLoading(author.authorId, 'verify')}
                                      className="bg-green-600 hover:bg-green-700 text-white w-full py-1 text-[9px] font-bold rounded shadow transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                    >{isActionLoading(author.authorId, 'verify') ? 'Verifying…' : '✓ Verify'}</button>
                                    <button
                                      onClick={() => handleRejectPayment(author.authorId)}
                                      disabled={isActionLoading(author.authorId, 'rejectpay')}
                                      className="bg-red-600 hover:bg-red-700 text-white w-full py-1 text-[9px] font-bold rounded shadow transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                    >{isActionLoading(author.authorId, 'rejectpay') ? '...' : '✗ Reject'}</button>
                                  </div>
                                )}
                                {!paymentInfo.isExempt && !paymentInfo.isVerified && !author.paymentScreenshot && (eventBreakdown?.registrationFee > 0) && (author.optInStatus === 'Approved' || author.optInStatus === 'Registered') && (
                                  <button
                                    onClick={() => handleRemindSingleAuthor(author.authorId, author.authorName)}
                                    disabled={isActionLoading(author.authorId, 'remind')}
                                    className="bg-amber-500 hover:bg-amber-600 text-white px-2 py-1 rounded text-[9px] font-bold shadow-sm transition-colors flex items-center gap-1 w-full justify-center mt-1 disabled:opacity-60 disabled:cursor-not-allowed"
                                    title="Send Payment Reminder Email"
                                  >
                                    <Bell size={10} /> {isActionLoading(author.authorId, 'remind') ? 'Reminding…' : 'Remind Payment'}
                                  </button>
                                )}
                                {!paymentInfo.isExempt && (
                                  <button
                                    onClick={() => openUploadModal(author)}
                                    className={`w-full py-1 px-2 rounded text-[9px] font-bold shadow-sm transition-all flex items-center justify-center gap-1 mt-1 ${
                                      author.paymentStatus === 'Paid' || author.paymentStatus === 'Confirmed'
                                        ? 'bg-slate-700 hover:bg-slate-800 text-white'
                                        : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                    }`}
                                    title={author.paymentStatus === 'Paid' ? 'Re-upload / update payment proof' : 'Upload payment proof on behalf of author'}
                                  >
                                    <UploadCloud size={11} />
                                    {author.paymentStatus === 'Paid' || author.paymentStatus === 'Confirmed'
                                      ? (author.paymentScreenshot ? 'Re-upload Proof' : 'Attach Proof')
                                      : 'Upload Payment Proof'}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                      </td>
                    </tr>
                  );
                }

                const candidateBooks = isEditing ? getAuthorCandidateBooks(author) : [];
                const rowSpan = author.books.length + (isEditing ? 1 : 0);
                const expectedPerTitleFee =
                  eventBreakdown?.feeType === "Per Title" && (eventBreakdown?.registrationFee || 0) > 0
                    ? (eventBreakdown.registrationFee || 0) * author.books.length
                    : null;

                return (
                  <React.Fragment key={author.authorId}>
                    {author.books.map((book: any, bIdx: number) => {
                      const mrp = parseFloat(book.overrideMrp) || parseFloat(book.mrp) || parseFloat(book.book?.mrp) || 0;
                      const isFirstBook = bIdx === 0;

                      return (
                        <tr key={`${author.authorId}-${book.bookId || bIdx}`} className="hover:brightness-95 transition-all">
                          {isFirstBook && (
                            <td rowSpan={rowSpan} className="border-[1.5px] border-black bg-red-600 text-white font-bold text-center p-1">
                              {aIdx + 1}
                            </td>
                          )}
                          
                          <td className="border-[1.5px] border-black bg-[#ffcccc] text-black font-bold p-1 px-2 max-w-[230px] text-left" title={book.title || book.book?.title}>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate">{book.title || book.book?.title || "Unknown"}</span>
                              {isEditing && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveBookFromAuthor(author.authorId, bIdx)}
                                  className="shrink-0 p-1 rounded bg-red-600 hover:bg-red-700 text-white transition-colors"
                                  title="Remove book title from this event"
                                >
                                  <Trash size={11} />
                                </button>
                              )}
                            </div>
                          </td>
                          
                          {isFirstBook && (
                            <td rowSpan={rowSpan} className="border-[1.5px] border-black bg-green-400 text-black font-bold text-center p-1">
                              {isEditing ? (
                                <div className="flex flex-col items-center gap-1">
                                  <input
                                    type="number"
                                    className="w-full h-full p-1 bg-white/80 rounded border border-black/30 text-center outline-none font-bold text-black"
                                    value={author.amountPaid !== null && author.amountPaid !== undefined ? author.amountPaid : (isExempt ? 0 : (paymentInfo.isVerified ? paymentInfo.amountPaid : ""))}
                                    onChange={(e) => handleAmountPaidChange(author.authorId, e.target.value)}
                                    placeholder="0"
                                  />
                                  {!isExempt && expectedPerTitleFee !== null && Number(author.amountPaid) !== expectedPerTitleFee && (
                                    <button
                                      type="button"
                                      onClick={() => handleAmountPaidChange(author.authorId, String(expectedPerTitleFee))}
                                      className="text-[9px] bg-black text-white px-1.5 py-0.5 rounded hover:bg-gray-800 whitespace-nowrap"
                                      title={`Set fee to ${author.books.length} title(s) × ₹${eventBreakdown.registrationFee}`}
                                    >
                                      Set ₹{expectedPerTitleFee}
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div className="flex flex-col items-center justify-center">
                                  <span>{paymentInfo.displayStr}</span>
                                  {isExempt && (
                                    <span className="text-[8px] font-bold text-purple-800 uppercase tracking-wider block">
                                      (Waived)
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          )}
                      
                      <td className={`border-[1.5px] border-black p-0 ${isEditing ? 'bg-white' : 'bg-[#ffddaa]'} text-black font-mono font-bold`}>
                        {isEditing ? (
                          <input
                            type="number"
                            className="w-full h-full p-1 bg-transparent border-none text-center outline-none font-bold font-mono"
                            value={book.overrideMrp !== undefined && book.overrideMrp !== "" ? book.overrideMrp : mrp}
                            onChange={(e) => handleMrpChange(author.authorId, bIdx, e.target.value)}
                          />
                        ) : (
                          <div className="p-1 text-center">{mrp}</div>
                        )}
                      </td>
                      
                      {isFirstBook && (
                        <td rowSpan={rowSpan} className="border-[1.5px] border-black bg-[#00ffff] text-black font-bold p-1 px-2 truncate max-w-[150px] text-left">
                          {author.authorName}
                        </td>
                      )}
                      
                      <td className="border-[1.5px] border-black bg-[#ffddaa] text-black text-center p-1 font-bold">
                        {book.suggestedCopies !== undefined ? book.suggestedCopies : (book.listedStock || 0)}
                      </td>
                      
                      <td className={`border-[1.5px] border-black text-black ${isEditing ? 'p-0' : 'p-1 text-center font-bold'} bg-white`}>
                        {isEditing ? (
                          <input 
                            type="number"
                            className="w-full h-full p-1 bg-transparent border-none text-center outline-none font-bold"
                            value={book.actualSent}
                            onChange={(e) => handleActualSentChange(author.authorId, bIdx, e.target.value)}
                          />
                        ) : (
                          book.actualSent
                        )}
                      </td>
                      
                      {dayColumns.map(dc => (
                        <td key={dc.label} className={`border-[1.5px] border-black ${isEditing ? 'p-0' : 'p-1 text-center font-bold'} bg-white`}>
                          {isEditing ? (
                            <input 
                              type="number"
                              className="w-full h-full p-1 bg-transparent border-none text-center outline-none font-bold"
                              value={book.manualDailySales?.[dc.dateStr]?.sold ?? ""}
                              onChange={(e) => handleCellChange(author.authorId, bIdx, dc.dateStr, e.target.value)}
                            />
                          ) : (
                            book.manualDailySales?.[dc.dateStr]?.sold ?? ""
                          )}
                        </td>
                      ))}
                      
                      <td className={`border-[1.5px] border-black text-black ${isEditing ? 'p-0' : 'text-center font-bold p-1'} bg-white`}>
                        {isEditing ? (
                          <input
                            type="number"
                            min={0}
                            className="w-full h-full p-1 bg-transparent border-none text-center outline-none font-bold"
                            value={book.soldStock ?? ""}
                            onChange={(e) => handleSoldStockChange(author.authorId, bIdx, e.target.value)}
                          />
                        ) : (
                          book.soldStock
                        )}
                      </td>
                      <td className="border-[1.5px] border-black bg-[#e6f4ea] text-black text-center font-bold p-1">
                        ₹{(book.soldStock || 0) * mrp}
                      </td>

                      {isFirstBook && (
                        <td rowSpan={rowSpan} className="border-[1.5px] border-black bg-white p-1 text-center font-bold">
                          {isExempt ? (
                            <span className="px-2 py-0.5 text-[9px] rounded-full text-purple-900 bg-purple-200 whitespace-nowrap font-bold">
                              Exempt (₹0)
                            </span>
                          ) : author.optInStatus === 'Rejected' ? (
                            <span className="px-2 py-0.5 text-[9px] rounded-full text-red-900 bg-red-300 whitespace-nowrap font-bold">
                              Rejected
                            </span>
                          ) : (author.optInStatus === 'Pending Approval' || author.optInStatus === 'Pending') ? (
                            <span className="px-2 py-0.5 text-[9px] rounded-full text-yellow-900 bg-yellow-300 animate-pulse whitespace-nowrap font-bold">
                              Pending Approval
                            </span>
                          ) : (eventBreakdown?.registrationFee > 0 && author.paymentStatus !== 'Paid' && author.paymentStatus !== 'Confirmed') ? (
                            author.paymentScreenshot ? (
                              <span className="text-yellow-600 animate-pulse uppercase tracking-widest text-[9px] font-bold">Verify Payment</span>
                            ) : (
                              <span className="text-yellow-600 animate-pulse uppercase tracking-widest text-[9px] font-bold">Pending Payment</span>
                            )
                          ) : (
                            <span className="px-2 py-0.5 text-[9px] rounded-full text-green-900 bg-green-300 whitespace-nowrap font-bold">
                              {author.optInStatus || "Registered"}
                            </span>
                          )}
                        </td>
                      )}
                      
                      {isFirstBook && (
                        <td rowSpan={rowSpan} className="border-[1.5px] border-black bg-gray-50 p-1 text-center">
                          {isEditing ? (
                            <div className="flex flex-col gap-1 px-1">
                              <button 
                                onClick={() => saveAuthorData(author.authorId)}
                                disabled={isSaving}
                                className="bg-emerald-600 text-white flex items-center justify-center gap-1 py-1 px-2 rounded shadow text-[9px] font-bold hover:bg-emerald-700 disabled:opacity-50 w-full"
                              >
                                <Save className="w-3 h-3" /> Save
                              </button>
                              <button 
                                onClick={() => {
                                  setEditingAuthorId(null);
                                  onRefresh();
                                }}
                                disabled={isSaving}
                                className="bg-red-500 text-white flex items-center justify-center gap-1 py-1 px-2 rounded shadow text-[9px] font-bold hover:bg-red-600 disabled:opacity-50 w-full"
                              >
                                <X className="w-3 h-3" /> Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1 w-full">
                              <button 
                                onClick={() => {
                                  setEditingAuthorId(author.authorId);
                                  setBookToAddId("");
                                }}
                                className="bg-indigo-600 text-white flex items-center justify-center gap-1 py-1.5 px-3 rounded shadow text-[10px] font-bold hover:bg-indigo-700 w-full"
                              >
                                <Edit className="w-3 h-3" /> Edit
                              </button>
                              
                              {(author.optInStatus === "Pending Approval" || author.optInStatus === "Pending") && (
                                <div className="flex gap-1 mt-1 w-full">
                                  <button
                                    onClick={() => handleApprove(author.authorId)}
                                    disabled={isActionLoading(author.authorId, 'approve')}
                                    className="bg-green-600 text-white w-full py-1 text-[9px] font-bold rounded hover:bg-green-700 disabled:opacity-60 disabled:cursor-not-allowed"
                                  >{isActionLoading(author.authorId, 'approve') ? '...' : '✓'}</button>
                                  <button
                                    onClick={() => handleReject(author.authorId)}
                                    disabled={isActionLoading(author.authorId, 'reject')}
                                    className="bg-red-600 text-white w-full py-1 text-[9px] font-bold rounded hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
                                  >{isActionLoading(author.authorId, 'reject') ? '...' : '✗'}</button>
                                </div>
                              )}
                              {author.paymentScreenshot && author.paymentStatus !== 'Paid' && (
                                <div className="flex gap-1 mt-1 w-full">
                                  <button
                                    onClick={() => handleVerifyPayment(author.authorId)}
                                    disabled={isActionLoading(author.authorId, 'verify')}
                                    className="bg-green-600 hover:bg-green-700 text-white w-full py-1 text-[9px] font-bold rounded shadow transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                  >{isActionLoading(author.authorId, 'verify') ? 'Verifying…' : '✓ Verify'}</button>
                                  <button
                                    onClick={() => handleRejectPayment(author.authorId)}
                                    disabled={isActionLoading(author.authorId, 'rejectpay')}
                                    className="bg-red-600 hover:bg-red-700 text-white w-full py-1 text-[9px] font-bold rounded shadow transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                                  >{isActionLoading(author.authorId, 'rejectpay') ? '...' : '✗ Reject'}</button>
                                </div>
                              )}
                              {!paymentInfo.isExempt && !paymentInfo.isVerified && !author.paymentScreenshot && (eventBreakdown?.registrationFee > 0) && (author.optInStatus === 'Approved' || author.optInStatus === 'Registered') && (
                                <button
                                  onClick={() => handleRemindSingleAuthor(author.authorId, author.authorName)}
                                  disabled={isActionLoading(author.authorId, 'remind')}
                                  className="bg-amber-500 hover:bg-amber-600 text-white px-2 py-1 rounded text-[9px] font-bold shadow-sm transition-colors flex items-center gap-1 w-full justify-center mt-1 disabled:opacity-60 disabled:cursor-not-allowed"
                                  title="Send Payment Reminder Email"
                                >
                                  <Bell size={10} /> {isActionLoading(author.authorId, 'remind') ? 'Reminding…' : 'Remind Payment'}
                                </button>
                              )}
                              {!paymentInfo.isExempt && (
                                <button
                                  onClick={() => openUploadModal(author)}
                                  className={`w-full py-1 px-2 rounded text-[9px] font-bold shadow-sm transition-all flex items-center justify-center gap-1 mt-1 ${
                                    author.paymentStatus === 'Paid' || author.paymentStatus === 'Confirmed'
                                      ? 'bg-slate-700 hover:bg-slate-800 text-white'
                                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                  }`}
                                  title={author.paymentStatus === 'Paid' ? 'Re-upload / update payment proof' : 'Upload payment proof on behalf of author'}
                                >
                                  <UploadCloud size={11} />
                                  {author.paymentStatus === 'Paid' || author.paymentStatus === 'Confirmed'
                                    ? (author.paymentScreenshot ? 'Re-upload Proof' : 'Attach Proof')
                                    : 'Upload Payment Proof'}
                                </button>
                              )}

                              {author.paymentScreenshot && (
                                <a href={`${import.meta.env.VITE_API_URL || "http://localhost:3001"}${author.paymentScreenshot}`} target="_blank" rel="noopener noreferrer" className="text-[9px] text-blue-600 underline font-semibold text-center block mt-1 hover:text-blue-800">
                                  View Payment Proof
                                </a>
                              )}
                              {author.transactionId && (
                                <div className="text-[9px] text-gray-500 font-medium text-center truncate mt-0.5">
                                  Txn ID: {author.transactionId}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                    );
                  })}
                  {isEditing && (
                    <tr key={`${author.authorId}-add-book`} className="bg-indigo-50/70">
                      <td className="border-[1.5px] border-black p-1.5 bg-[#ffe5e5]">
                        {candidateBooks.length > 0 ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              className="border border-gray-400 rounded px-1.5 py-1 text-[11px] text-black bg-white flex-1 min-w-[130px] max-w-[175px]"
                              value={bookToAddId}
                              onChange={(e) => setBookToAddId(e.target.value)}
                            >
                              <option value="">+ Add book title...</option>
                              {candidateBooks.map((cb: any) => (
                                <option key={cb.id} value={cb.id}>
                                  {cb.title} (₹{cb.mrp ?? 0})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!bookToAddId}
                              onClick={() => handleAddBookToAuthor(author.authorId, bookToAddId)}
                              className="bg-indigo-600 text-white px-2 py-1 rounded text-[10px] font-bold hover:bg-indigo-700 disabled:opacity-40 shrink-0"
                            >
                              Add
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] italic text-gray-600 px-1">All author titles added</span>
                        )}
                      </td>
                      <td className="border-[1.5px] border-black bg-[#ffddaa]/40 p-1"></td>
                      <td colSpan={4 + dayColumns.length} className="border-[1.5px] border-black p-1.5 text-[10px] text-gray-600 italic text-left">
                        Add or remove titles above, then click Save.
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
                })
              )}
              
              {/* Grand Total Footer */}
              {authors.length > 0 && (
                <tr className="bg-[#FFE600] font-bold text-black border-t-2 border-black">
                  <td colSpan={2} className="border-[1.5px] border-black text-right p-2 uppercase tracking-widest text-[11px]">
                    GRAND TOTAL
                  </td>
                  <td className="border-[1.5px] border-black text-center p-2 text-xs bg-white">
                    ₹{totalAmountPaid}
                  </td>
                  <td colSpan={4 + (dayColumns.length > 0 ? dayColumns.length : 0)} className="border-[1.5px] border-black"></td>
                  <td className="border-[1.5px] border-black text-center p-2 text-xs bg-white">
                    {totalSold}
                  </td>
                  <td className="border-[1.5px] border-black text-center p-2 text-xs bg-white">
                    ₹{totalRevenue}
                  </td>
                  <td colSpan={2} className="border-[1.5px] border-black"></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        
        {/* GLOBAL OVERRIDES */}
        <div className="bg-gray-100 border-t-[1.5px] border-black p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-black text-black text-[13px] uppercase tracking-widest m-0">Global Overrides</h3>
            <p className="text-[10px] font-bold text-gray-800 m-0 mt-0.5">For events without individual breakdown (Overrides computed totals).</p>
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex flex-col">
              <label className="text-[10px] font-black uppercase text-black mb-1">Total Authors</label>
              <input type="number" value={globalAuthors} onChange={e => setGlobalAuthors(e.target.value)} className="border-[1.5px] border-black p-1.5 text-xs w-24 outline-none font-bold text-center" placeholder="Auto" />
            </div>
            <div className="flex flex-col">
              <label className="text-[10px] font-black uppercase text-black mb-1">Total Books Sold</label>
              <input type="number" value={globalSold} onChange={e => setGlobalSold(e.target.value)} className="border-[1.5px] border-black p-1.5 text-xs w-24 outline-none font-bold text-center" placeholder="Auto" />
            </div>
            <div className="flex flex-col">
              <label className="text-[10px] font-black uppercase text-black mb-1">Total Revenue (₹)</label>
              <input type="number" value={globalRevenue} onChange={e => setGlobalRevenue(e.target.value)} className="border-[1.5px] border-black p-1.5 text-xs w-28 outline-none font-bold text-center" placeholder="Auto" />
            </div>
            <button onClick={handleSaveGlobals} disabled={isSavingGlobals} className="bg-black text-white px-4 py-1.5 text-xs font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50 border-[1.5px] border-black h-[33px]">
              {isSavingGlobals ? "SAVING..." : "SAVE GLOBALS"}
            </button>
          </div>
        </div>
      </div>

      {/* ADMIN UPLOAD PAYMENT PROOF MODAL */}
      {uploadModalAuthor && (
        <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-200 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center font-bold">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-gray-900">Upload Payment Proof</h3>
                  <p className="text-xs text-gray-500">Record & verify payment on behalf of the author</p>
                </div>
              </div>
              <button
                onClick={() => setUploadModalAuthor(null)}
                className="w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUploadProofSubmit} className="space-y-4 pt-4">
              {/* Author & Event Banner */}
              <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-3 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-black uppercase tracking-wider text-indigo-600">Author</div>
                  <div className="font-bold text-indigo-950 text-sm">{uploadModalAuthor.authorName}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-black uppercase tracking-wider text-indigo-600">Event</div>
                  <div className="font-bold text-indigo-950 text-xs truncate max-w-[160px]">{eventBreakdown.name}</div>
                </div>
              </div>

              {/* File Upload / Screenshot */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">
                  Payment Screenshot / Receipt (Image or PDF)
                </label>
                <div className="border-2 border-dashed border-gray-300 hover:border-indigo-500 rounded-xl p-4 text-center transition-colors bg-gray-50/50">
                  <input
                    type="file"
                    id="adminPaymentProofInput"
                    accept="image/*,application/pdf"
                    onChange={e => {
                      if (e.target.files && e.target.files[0]) {
                        setUploadFile(e.target.files[0]);
                      }
                    }}
                    className="hidden"
                  />
                  <label htmlFor="adminPaymentProofInput" className="cursor-pointer flex flex-col items-center gap-1.5">
                    <ImageIcon className="w-8 h-8 text-gray-400" />
                    {uploadFile ? (
                      <div className="text-xs font-bold text-indigo-600 truncate max-w-[300px]">
                        Selected: {uploadFile.name}
                      </div>
                    ) : (
                      <>
                        <span className="text-xs font-bold text-indigo-600 hover:underline">
                          Click to browse and upload screenshot
                        </span>
                        <span className="text-[10px] text-gray-400">
                          (Optional if recording offline/cash payment)
                        </span>
                      </>
                    )}
                  </label>
                </div>
              </div>

              {/* Amount Paid */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Amount Paid (₹) <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2 text-xs font-bold text-gray-500">₹</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={uploadAmount}
                    onChange={e => setUploadAmount(e.target.value)}
                    placeholder="Enter amount paid"
                    className="w-full pl-8 pr-3 py-2 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              {/* Transaction ID / Reference */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Transaction ID / UTR / Reference No.
                </label>
                <input
                  type="text"
                  value={uploadTxnId}
                  onChange={e => setUploadTxnId(e.target.value)}
                  placeholder="e.g. UPI-123456789 or CASH"
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs font-medium text-gray-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              {/* Auto Confirm Checkbox */}
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex items-start gap-2.5">
                <input
                  type="checkbox"
                  id="autoConfirmCheck"
                  checked={uploadAutoConfirm}
                  onChange={e => setUploadAutoConfirm(e.target.checked)}
                  className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
                />
                <label htmlFor="autoConfirmCheck" className="text-xs text-emerald-950 font-medium cursor-pointer">
                  <span className="font-bold block text-emerald-900">Mark as Paid & Confirmed immediately</span>
                  Automatically updates payment status to &quot;Paid&quot;, confirms participation slot, and sends confirmation email.
                </label>
              </div>

              {/* Buttons */}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadModalAuthor(null)}
                  disabled={isUploadingProof}
                  className="px-4 py-2 border border-gray-300 hover:bg-gray-100 text-gray-700 rounded-xl text-xs font-bold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploadingProof}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-md transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isUploadingProof ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" /> Save & Confirm Payment
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
