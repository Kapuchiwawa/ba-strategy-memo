// Firebaseから必要な機能を読み込む
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getFirestore,
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// Firebaseの設定
const firebaseConfig = {
  apiKey: "AIzaSyAnYQfgnTjdOp8uknYemon2BwCdaC8LB6o",
  authDomain: "ba-strategy-memo-jp.firebaseapp.com",
  projectId: "ba-strategy-memo-jp",
  storageBucket: "ba-strategy-memo-jp.firebasestorage.app",
  messagingSenderId: "329667143154",
  appId: "1:329667143154:web:c674488e1866a4e651f76b"
};

// Firebaseを開始
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

let memos = [];
let selectedCategory = "全部";
let selectedMemoId = null;
let editingMemoId = null;
let currentUser = null;
let unsubscribeMemos = null;

let currentSort = localStorage.getItem("memoSort") || "manual";

let isReorderMode = false;
let draggedMemoId = null;
let draggedMemoIds = [];
let draggedBlockKey = null;

// 子項目を同じ親の中だけで並べ替えるための状態
let draggedChildMemoId = null;
let draggedChildGroupName = null;

let placeholderElement = null;

const COLLAPSED_GROUPS_STORAGE_KEY = "collapsedMemoGroups";
let collapsedGroups = loadCollapsedGroups();

const memoList = document.getElementById("memoList");
const memoTitle = document.getElementById("memoTitle");
const memoBody = document.getElementById("memoBody");
const categoryButtons = document.querySelectorAll(".category-button");

const titleInput = document.getElementById("titleInput");
const groupInput = document.getElementById("groupInput");
const categoryCheckboxes = document.querySelectorAll(".category-checkbox");
const bodyInput = document.getElementById("bodyInput");
function updateBodyInputMinHeight() {
  // 現在ユーザーが広げている高さを覚える
  const currentHeight = bodyInput.getBoundingClientRect().height;

  // 内容だけで必要な高さを測る
  bodyInput.style.height = "auto";
  bodyInput.style.minHeight = "0";

  const contentHeight = bodyInput.scrollHeight;

  // 最低でも120px、文章が多ければ文章分の高さを最低値にする
  const minimumHeight = Math.max(120, contentHeight);

  bodyInput.style.minHeight = `${minimumHeight}px`;

  // 手動で大きくしていた場合は、その大きさを維持する
  bodyInput.style.height =
    `${Math.max(currentHeight, minimumHeight)}px`;
}

bodyInput.addEventListener("input", () => {
  updateBodyInputMinHeight();
});

const addMemoButton = document.getElementById("addMemoButton");
const editMemoButton = document.getElementById("editMemoButton");
const cancelEditButton = document.getElementById("cancelEditButton");
const deleteMemoButton = document.getElementById("deleteMemoButton");

const openFormButton = document.getElementById("openFormButton");
const newMemoForm = document.querySelector(".new-memo-form");

const loginButton = document.getElementById("loginButton");
const logoutButton = document.getElementById("logoutButton");
const userName = document.getElementById("userName");

const sortSelect = document.getElementById("sortSelect");
const reorderButton = document.getElementById("reorderButton");
const finishReorderButton = document.getElementById("finishReorderButton");

sortSelect.value = currentSort;

function getTimeValue(value) {
  if (!value) {
    return 0;
  }

  if (typeof value.toMillis === "function") {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value;
  }

  return new Date(value).getTime() || 0;
}

function sortMemos(memosToSort) {
  const sortedMemos = [...memosToSort];

  sortedMemos.sort((a, b) => {
    if (currentSort === "manual") {
      const orderA = a.sortOrder ?? getTimeValue(a.createdAt);
      const orderB = b.sortOrder ?? getTimeValue(b.createdAt);
      return orderA - orderB;
    }

    if (currentSort === "updatedDesc") {
      return getTimeValue(b.updatedAt) - getTimeValue(a.updatedAt);
    }

    if (currentSort === "createdDesc") {
      return getTimeValue(b.createdAt) - getTimeValue(a.createdAt);
    }

    if (currentSort === "titleAsc") {
      return String(a.title || "").localeCompare(String(b.title || ""), "ja");
    }

    return 0;
  });

  return sortedMemos;
}

function getMemoCategories(memo) {
  if (Array.isArray(memo.categories)) {
    return memo.categories;
  }

  if (memo.category) {
    return [memo.category];
  }

  return [];
}

function getMemoGroup(memo) {
  return String(memo.group || "").trim();
}

function loadCollapsedGroups() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(COLLAPSED_GROUPS_STORAGE_KEY) || "[]"
    );

    return new Set(Array.isArray(saved) ? saved : []);
  } catch (error) {
    console.warn("折りたたみ状態の読み込みに失敗しました。", error);
    return new Set();
  }
}

function saveCollapsedGroups() {
  localStorage.setItem(
    COLLAPSED_GROUPS_STORAGE_KEY,
    JSON.stringify(Array.from(collapsedGroups))
  );
}

function buildMemoBlocks(sortedMemos) {
  const groupedMemos = new Map();

  sortedMemos.forEach((memo) => {
    const groupName = getMemoGroup(memo);

    if (groupName === "") {
      return;
    }

    if (!groupedMemos.has(groupName)) {
      groupedMemos.set(groupName, []);
    }

    groupedMemos.get(groupName).push(memo);
  });

  const addedGroups = new Set();
  const blocks = [];

  sortedMemos.forEach((memo) => {
    const groupName = getMemoGroup(memo);

    if (groupName === "") {
      blocks.push({
        key: `memo:${memo.id}`,
        groupName: "",
        memos: [memo]
      });
      return;
    }

    if (addedGroups.has(groupName)) {
      return;
    }

    addedGroups.add(groupName);
    blocks.push({
      key: `group:${groupName}`,
      groupName: groupName,
      memos: groupedMemos.get(groupName) || []
    });
  });

  return blocks;
}

function setBlockMemoIds(element, memoIds) {
  element.dataset.memoIds = JSON.stringify(memoIds);
}

function getBlockMemoIds(element) {
  try {
    const memoIds = JSON.parse(element.dataset.memoIds || "[]");
    return Array.isArray(memoIds) ? memoIds : [];
  } catch (error) {
    console.warn("並び替え用IDの読み込みに失敗しました。", error);
    return [];
  }
}

function getSelectedCategories() {
  return Array.from(categoryCheckboxes)
    .filter((checkbox) => {
      return checkbox.checked;
    })
    .map((checkbox) => {
      return checkbox.value;
    });
}

function setSelectedCategories(categories) {
  categoryCheckboxes.forEach((checkbox) => {
    checkbox.checked = categories.includes(checkbox.value);
  });
}

function clearMemoForm() {
  titleInput.value = "";
  groupInput.value = "";
  bodyInput.value = "";
  setSelectedCategories([]);

  bodyInput.style.height = "120px";
  bodyInput.style.minHeight = "120px";
}

// ログイン中のユーザー専用のメモ保存場所
function getMemosCollection() {
  return collection(db, "users", currentUser.uid, "memos");
}

function openForm() {
  if (!currentUser) {
    alert("先にGoogleでログインしてください");
    return;
  }

  newMemoForm.classList.remove("hidden");
}

function closeForm() {
  newMemoForm.classList.add("hidden");
}

function showLoginMessage() {
  memoList.innerHTML = "";
  memoTitle.textContent = "ログインしてください";
  memoBody.textContent = "Googleでログインすると、PCとスマホで同じメモを使えます。";
}

function showMemo(memoId) {
  const memo = memos.find((memo) => {
    return memo.id === memoId;
  });

  if (!memo) {
    selectedMemoId = null;
    memoTitle.textContent = "メモがありません";
    memoBody.textContent = "このカテゴリには、まだメモがありません。";
    return;
  }

  const categories = getMemoCategories(memo);
  const groupName = getMemoGroup(memo);

  const groupText = groupName !== "" ? `グループ：${groupName}\n` : "";
  const categoryText = categories.length > 0 ? `項目：${categories.join(" / ")}\n\n` : "";

  selectedMemoId = memo.id;
  memoTitle.textContent = memo.title;
  memoBody.textContent = groupText + categoryText + memo.body;
}

function updateCategoryButton() {
  categoryButtons.forEach((button) => {
    button.classList.remove("active");

    if (button.dataset.category === selectedCategory) {
      button.classList.add("active");
    }
  });
}

function updateAuthUI() {
  if (currentUser) {
    userName.textContent = currentUser.displayName || currentUser.email || "ログイン中";

    loginButton.classList.add("hidden");
    logoutButton.classList.remove("hidden");

    openFormButton.disabled = false;
    editMemoButton.disabled = false;
    deleteMemoButton.disabled = false;
    addMemoButton.disabled = false;
  } else {
    userName.textContent = "未ログイン";

    loginButton.classList.remove("hidden");
    logoutButton.classList.add("hidden");

    openFormButton.disabled = true;
    editMemoButton.disabled = true;
    deleteMemoButton.disabled = true;
    addMemoButton.disabled = true;
  }
}

function isMemoVisible(memo) {
  if (selectedCategory === "全部") {
    return true;
  }

  return getMemoCategories(memo).includes(selectedCategory);
}

function createMemoItem(memo, isChild = false) {
  const li = document.createElement("li");
  const titleArea = document.createElement("span");

  li.className = "memo-item";
  li.dataset.memoId = memo.id;

  if (isChild) {
    li.classList.add("memo-child-item");
  }

  titleArea.className = "memo-item-title";
  titleArea.textContent = memo.title;
  li.appendChild(titleArea);

  if (memo.id === editingMemoId) {
    li.classList.add("editing");
  }

  li.addEventListener("click", () => {
    if (isReorderMode) {
      return;
    }

    showMemo(memo.id);
  });

  return li;
}

function setupBlockDrag(dragElement, blockKey, memoIds, visualElement = dragElement) {
  if (!isReorderMode || currentSort !== "manual") {
    dragElement.draggable = false;
    return;
  }

  dragElement.draggable = true;
  visualElement.classList.add("reorder-mode");

  dragElement.addEventListener("dragstart", (event) => {
    if (!isReorderMode || currentSort !== "manual") {
      event.preventDefault();
      return;
    }

    // 親をドラッグしている間は、子項目のドラッグ状態を使わない
    draggedChildMemoId = null;
    draggedChildGroupName = null;

    draggedBlockKey = blockKey;
    draggedMemoIds = [...memoIds];
    draggedMemoId = memoIds[0] || null;

    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", blockKey);

    visualElement.classList.add("dragging");
  });

  dragElement.addEventListener("dragend", () => {
    draggedBlockKey = null;
    draggedMemoIds = [];
    draggedMemoId = null;
    removePlaceholder();

    document.querySelectorAll(".memo-block.dragging").forEach((item) => {
      item.classList.remove("dragging");
    });
  });
}

function getDragAfterChild(container, y) {
  const childItems = Array.from(
    container.querySelectorAll(".memo-child-item:not(.dragging-child)")
  );

  const result = childItems.reduce(
    (closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;

      if (offset < 0 && offset > closest.offset) {
        return {
          offset: offset,
          element: child
        };
      }

      return closest;
    },
    {
      offset: Number.NEGATIVE_INFINITY,
      element: null
    }
  );

  return result.element;
}

async function saveChildOrderWithinGroup(groupName, orderIds) {
  const visibleGroupMemos = sortMemos(
    memos.filter((memo) => {
      return isMemoVisible(memo) && getMemoGroup(memo) === groupName;
    })
  );

  if (orderIds.length !== visibleGroupMemos.length) {
    return;
  }

  const memoMap = new Map();

  visibleGroupMemos.forEach((memo) => {
    memoMap.set(memo.id, memo);
  });

  const baseOrder = Date.now();
  const orderValues = visibleGroupMemos.map((memo, index) => {
    return memo.sortOrder ?? getTimeValue(memo.createdAt) ?? (baseOrder + index);
  });

  await Promise.all(
    orderIds.map((memoId, index) => {
      const memo = memoMap.get(memoId);

      if (!memo) {
        return Promise.resolve();
      }

      const newSortOrder = orderValues[index];
      memo.sortOrder = newSortOrder;

      return updateDoc(doc(db, "users", currentUser.uid, "memos", memoId), {
        sortOrder: newSortOrder
      });
    })
  );

  selectedMemoId = draggedChildMemoId || selectedMemoId;
  renderMemoList();
}

function setupChildDrag(childElement, memo, groupName) {
  if (!isReorderMode || currentSort !== "manual") {
    childElement.draggable = false;
    return;
  }

  childElement.draggable = true;
  childElement.classList.add("child-reorder-mode");

  childElement.addEventListener("dragstart", (event) => {
    if (!isReorderMode || currentSort !== "manual") {
      event.preventDefault();
      return;
    }

    // 親ブロック側のdragstartまで伝わると、グループ全体の移動になってしまう
    event.stopPropagation();

    draggedBlockKey = null;
    draggedMemoIds = [];
    draggedMemoId = memo.id;
    draggedChildMemoId = memo.id;
    draggedChildGroupName = groupName;

    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", memo.id);

    childElement.classList.add("dragging-child");
  });

  childElement.addEventListener("dragend", (event) => {
    event.stopPropagation();

    draggedChildMemoId = null;
    draggedChildGroupName = null;
    draggedMemoId = null;
    removePlaceholder();

    document.querySelectorAll(".memo-child-item.dragging-child").forEach((item) => {
      item.classList.remove("dragging-child");
    });
  });
}

function setupGroupChildDropZone(groupItems, groupName) {
  groupItems.addEventListener("dragover", (event) => {
    if (
      !isReorderMode
      || currentSort !== "manual"
      || !draggedChildMemoId
      || draggedChildGroupName !== groupName
    ) {
      return;
    }

    // 子項目の並べ替えは、この親の中だけで完結させる
    event.preventDefault();
    event.stopPropagation();

    const placeholder = getPlaceholderElement();
    const afterElement = getDragAfterChild(groupItems, event.clientY);

    if (afterElement === null) {
      groupItems.appendChild(placeholder);
    } else {
      groupItems.insertBefore(placeholder, afterElement);
    }
  });

  groupItems.addEventListener("drop", async (event) => {
    if (
      !isReorderMode
      || currentSort !== "manual"
      || !draggedChildMemoId
      || draggedChildGroupName !== groupName
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const placeholder = getPlaceholderElement();

    if (placeholder.parentNode !== groupItems) {
      return;
    }

    const movedMemoId = draggedChildMemoId;

    const newOrderIds = Array.from(groupItems.children).flatMap((child) => {
      if (child.classList.contains("drag-placeholder")) {
        return [movedMemoId];
      }

      if (child.classList.contains("memo-child-item")) {
        const memoId = child.dataset.memoId;

        if (memoId && memoId !== movedMemoId) {
          return [memoId];
        }
      }

      return [];
    });

    removePlaceholder();

    try {
      await saveChildOrderWithinGroup(groupName, newOrderIds);
    } catch (error) {
      console.error(error);
      alert("子項目の並び替えの保存に失敗しました。");
    }
  });
}

function renderMemoList() {
  if (!currentUser) {
    showLoginMessage();
    return;
  }

  memoList.innerHTML = "";

  const filteredMemos = memos.filter((memo) => {
    return isMemoVisible(memo);
  });

  const sortedMemos = sortMemos(filteredMemos);

  if (sortedMemos.length === 0) {
    selectedMemoId = null;
    memoTitle.textContent = "メモがありません";
    memoBody.textContent = "このカテゴリには、まだメモがありません。";
    return;
  }

  const selectedMemoIsVisible = sortedMemos.some((memo) => {
    return memo.id === selectedMemoId;
  });

  if (!selectedMemoIsVisible) {
    selectedMemoId = sortedMemos[0].id;
  }

  const blocks = buildMemoBlocks(sortedMemos);

  blocks.forEach((block) => {
    const memoIds = block.memos.map((memo) => {
      return memo.id;
    });

    if (block.groupName === "") {
      const memo = block.memos[0];
      const memoElement = createMemoItem(memo, false);

      memoElement.classList.add("memo-block", "memo-single-block");
      memoElement.dataset.blockKey = block.key;
      setBlockMemoIds(memoElement, memoIds);
      setupBlockDrag(memoElement, block.key, memoIds);

      memoList.appendChild(memoElement);
      return;
    }

    const groupBlock = document.createElement("li");
    const groupTitle = document.createElement("div");
    const arrow = document.createElement("span");
    const groupNameArea = document.createElement("span");
    const countArea = document.createElement("span");
    const groupItems = document.createElement("ul");

    const isCollapsed = collapsedGroups.has(block.groupName);

    groupBlock.className = "memo-block memo-group-block";
    groupBlock.dataset.blockKey = block.key;
    groupBlock.dataset.groupName = block.groupName;
    setBlockMemoIds(groupBlock, memoIds);

    if (isCollapsed) {
      groupBlock.classList.add("collapsed");
    }

    groupTitle.className = "memo-group-title";
    groupTitle.setAttribute("role", "button");
    groupTitle.setAttribute("tabindex", "0");
    groupTitle.setAttribute("aria-expanded", String(!isCollapsed));

    arrow.className = "memo-group-arrow";
    arrow.textContent = "▼";

    groupNameArea.className = "memo-group-name";
    groupNameArea.textContent = block.groupName;

    countArea.className = "memo-group-count";
    countArea.textContent = `${block.memos.length}件`;

    groupTitle.appendChild(arrow);
    groupTitle.appendChild(groupNameArea);
    groupTitle.appendChild(countArea);

    groupItems.className = "memo-group-items";
    groupItems.setAttribute("aria-hidden", String(isCollapsed));

    block.memos.forEach((memo) => {
      const childItem = createMemoItem(memo, true);
      setupChildDrag(childItem, memo, block.groupName);
      groupItems.appendChild(childItem);
    });

    setupGroupChildDropZone(groupItems, block.groupName);

    const toggleGroup = () => {
      if (isReorderMode) {
        return;
      }

      const willCollapse = !groupBlock.classList.contains("collapsed");
      groupBlock.classList.toggle("collapsed", willCollapse);
      groupTitle.setAttribute("aria-expanded", String(!willCollapse));
      groupItems.setAttribute("aria-hidden", String(willCollapse));

      if (willCollapse) {
        collapsedGroups.add(block.groupName);
      } else {
        collapsedGroups.delete(block.groupName);
      }

      saveCollapsedGroups();
    };

    groupTitle.addEventListener("click", toggleGroup);
    groupTitle.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toggleGroup();
      }
    });

    groupBlock.appendChild(groupTitle);
    groupBlock.appendChild(groupItems);

    // グループ全体を動かすときは、親タイトル部分をドラッグする
    setupBlockDrag(groupTitle, block.key, memoIds, groupBlock);
    memoList.appendChild(groupBlock);
  });

  showMemo(selectedMemoId);
}

function getPlaceholderElement() {
  if (!placeholderElement) {
    placeholderElement = document.createElement("li");
    placeholderElement.className = "drag-placeholder";
    placeholderElement.textContent = "ここに移動";
  }

  return placeholderElement;
}

function removePlaceholder() {
  if (placeholderElement && placeholderElement.parentNode) {
    placeholderElement.parentNode.removeChild(placeholderElement);
  }
}

function getDragAfterBlock(container, y) {
  const draggableBlocks = Array.from(container.children).filter((child) => {
    return child.classList.contains("memo-block")
      && !child.classList.contains("dragging");
  });

  const result = draggableBlocks.reduce(
    (closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;

      if (offset < 0 && offset > closest.offset) {
        return {
          offset: offset,
          element: child
        };
      }

      return closest;
    },
    {
      offset: Number.NEGATIVE_INFINITY,
      element: null
    }
  );

  return result.element;
}

async function saveMemoOrderByIds(orderIds, selectedAfterMove = selectedMemoId) {
  const visibleMemos = memos.filter((memo) => {
    return isMemoVisible(memo);
  });

  const sortedMemos = sortMemos(visibleMemos);

  if (orderIds.length !== sortedMemos.length) {
    return;
  }

  const memoMap = new Map();

  sortedMemos.forEach((memo) => {
    memoMap.set(memo.id, memo);
  });

  const baseOrder = Date.now();

  const orderValues = sortedMemos.map((memo, index) => {
    const currentOrder = memo.sortOrder ?? getTimeValue(memo.createdAt);

    if (currentOrder) {
      return currentOrder;
    }

    return baseOrder + index;
  });

  await Promise.all(
    orderIds.map((memoId, index) => {
      const memo = memoMap.get(memoId);

      if (!memo) {
        return Promise.resolve();
      }

      const newSortOrder = orderValues[index];

      memo.sortOrder = newSortOrder;

      return updateDoc(doc(db, "users", currentUser.uid, "memos", memoId), {
        sortOrder: newSortOrder
      });
    })
  );

  selectedMemoId = selectedAfterMove;
  renderMemoList();
}

function startEditMemo() {
  if (!currentUser) {
    alert("先にGoogleでログインしてください");
    return;
  }

  if (selectedMemoId === null) {
    alert("編集するメモがありません");
    return;
  }

  const memo = memos.find((memo) => {
    return memo.id === selectedMemoId;
  });

  if (!memo) {
    alert("メモが見つかりません");
    return;
  }

  editingMemoId = memo.id;

  titleInput.value = memo.title;
  groupInput.value = memo.group || "";
  bodyInput.value = memo.body;
  setSelectedCategories(getMemoCategories(memo));



  addMemoButton.textContent = "更新";

  openForm();

  requestAnimationFrame(() => {
    function updateBodyInputMinHeight() {
      // 手動で広げた現在の高さを覚える
      const currentHeight = bodyInput.getBoundingClientRect().height;

      // 一度小さくして、本文そのものに必要な高さを測る
      bodyInput.style.minHeight = "120px";
      bodyInput.style.height = "0px";

      const contentHeight = bodyInput.scrollHeight + 2;
      const minimumHeight = Math.max(120, contentHeight);

      // 本文より小さくできないようにする
      bodyInput.style.minHeight = `${minimumHeight}px`;

      // すでに手動で大きくしていた場合は、その大きさを維持
      bodyInput.style.height =
        `${Math.max(currentHeight, minimumHeight)}px`;
    }
  });


  renderMemoList();

  newMemoForm.scrollIntoView({
    behavior: "smooth",
    block: "start"
  });
}

function cancelEdit() {
  editingMemoId = null;

  clearMemoForm();

  addMemoButton.textContent = "追加";

  closeForm();
  renderMemoList();
}

async function addOrUpdateMemo() {
  if (!currentUser) {
    alert("先にGoogleでログインしてください");
    return;
  }

  const title = titleInput.value.trim();
  const groupName = groupInput.value.trim();
  const categories = getSelectedCategories();
  const body = bodyInput.value;
  const primaryCategory = categories[0];

  if (title === "") {
    alert("タイトルを入力してください");
    return;
  }

  if (categories.length === 0) {
    alert("項目を1つ以上選んでください");
    return;
  }

  if (editingMemoId !== null) {
    const memoRef = doc(db, "users", currentUser.uid, "memos", editingMemoId);

    await updateDoc(memoRef, {
      title: title,
      group: groupName,
      category: primaryCategory,
      categories: categories,
      body: body,
      updatedAt: serverTimestamp()
    });

    selectedMemoId = editingMemoId;
    editingMemoId = null;
    addMemoButton.textContent = "追加";
  } else {
    const docRef = await addDoc(getMemosCollection(), {
      title: title,
      group: groupName,
      category: primaryCategory,
      categories: categories,
      body: body,
      sortOrder: Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    selectedMemoId = docRef.id;
  }

  clearMemoForm();

  selectedCategory = primaryCategory;
  updateCategoryButton();
  closeForm();
}

async function deleteSelectedMemo() {
  if (!currentUser) {
    alert("先にGoogleでログインしてください");
    return;
  }

  if (selectedMemoId === null) {
    alert("削除するメモがありません");
    return;
  }

  const memo = memos.find((memo) => {
    return memo.id === selectedMemoId;
  });

  if (!memo) {
    alert("メモが見つかりません");
    return;
  }

  const result = confirm(`「${memo.title}」を削除しますか？`);

  if (result === false) {
    return;
  }

  await deleteDoc(doc(db, "users", currentUser.uid, "memos", selectedMemoId));

  selectedMemoId = null;
  editingMemoId = null;

  clearMemoForm();
  addMemoButton.textContent = "追加";

  closeForm();
}

function startMemoListener() {
  if (unsubscribeMemos) {
    unsubscribeMemos();
    unsubscribeMemos = null;
  }

  unsubscribeMemos = onSnapshot(
    getMemosCollection(),
    (snapshot) => {
      memos = snapshot.docs.map((document) => {
        return {
          id: document.id,
          ...document.data()
        };
      });

      renderMemoList();
    },
    (error) => {
      console.error(error);
      memoTitle.textContent = "読み込みエラー";
      memoBody.textContent = "Firestoreからメモを読み込めませんでした。ルールやログイン状態を確認してください。";
    }
  );
}

categoryButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectedCategory = button.dataset.category;

    updateCategoryButton();
    renderMemoList();
  });
});

function updateReorderUI() {
  const isManualSort = currentSort === "manual";

  if (!isManualSort) {
    isReorderMode = false;
    draggedMemoId = null;
    draggedMemoIds = [];
    draggedBlockKey = null;
    draggedChildMemoId = null;
    draggedChildGroupName = null;
    removePlaceholder();

    reorderButton.classList.add("hidden");
    finishReorderButton.classList.add("hidden");
    sortSelect.disabled = false;
    return;
  }

  if (isReorderMode) {
    reorderButton.classList.add("hidden");
    finishReorderButton.classList.remove("hidden");
    sortSelect.disabled = true;
  } else {
    reorderButton.classList.remove("hidden");
    finishReorderButton.classList.add("hidden");
    sortSelect.disabled = false;
  }
}

function startReorderMode() {

  currentSort = "manual";
  localStorage.setItem("memoSort", currentSort);
  sortSelect.value = currentSort;

  isReorderMode = true;
  updateReorderUI();
  renderMemoList();

}

function finishReorderMode() {
  isReorderMode = false;
  draggedMemoId = null;
  draggedMemoIds = [];
  draggedBlockKey = null;
  draggedChildMemoId = null;
  draggedChildGroupName = null;

  updateReorderUI();
  renderMemoList();
}

sortSelect.addEventListener("change", () => {
  currentSort = sortSelect.value;
  localStorage.setItem("memoSort", currentSort);

  updateReorderUI();
  renderMemoList();
});

memoList.addEventListener("dragover", (event) => {
  if (
    !isReorderMode
    || currentSort !== "manual"
    || !draggedBlockKey
    || draggedMemoIds.length === 0
  ) {
    return;
  }

  event.preventDefault();

  const placeholder = getPlaceholderElement();
  const afterElement = getDragAfterBlock(memoList, event.clientY);

  if (afterElement === null) {
    memoList.appendChild(placeholder);
  } else {
    memoList.insertBefore(placeholder, afterElement);
  }
});

memoList.addEventListener("drop", async (event) => {
  if (
    !isReorderMode
    || currentSort !== "manual"
    || !draggedBlockKey
    || draggedMemoIds.length === 0
  ) {
    return;
  }

  event.preventDefault();

  const placeholder = getPlaceholderElement();

  if (!placeholder.parentNode) {
    return;
  }

  const movedMemoIds = [...draggedMemoIds];
  const movedBlockKey = draggedBlockKey;
  const selectedAfterMove = movedMemoIds.includes(selectedMemoId)
    ? selectedMemoId
    : (movedMemoIds[0] || selectedMemoId);

  const newOrderIds = Array.from(memoList.children).flatMap((child) => {
    if (child.classList.contains("drag-placeholder")) {
      return movedMemoIds;
    }

    if (!child.classList.contains("memo-block")) {
      return [];
    }

    if (child.dataset.blockKey === movedBlockKey) {
      return [];
    }

    return getBlockMemoIds(child);
  });

  removePlaceholder();

  try {
    await saveMemoOrderByIds(newOrderIds, selectedAfterMove);
  } catch (error) {
    console.error(error);
    alert("並び替えの保存に失敗しました。");
  }
});

reorderButton.addEventListener("click", () => {
  if (!currentUser) {
    alert("先にGoogleでログインしてください");
    return;
  }

  if (!currentUser) {
    alert("先にGoogleでログインしてください");
    return;
  }

  startReorderMode();
});

finishReorderButton.addEventListener("click", () => {
  finishReorderMode();
});

loginButton.addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, provider);
  } catch (error) {
    console.error(error);
    alert("Googleログインに失敗しました。Firebase Authenticationの設定を確認してください。");
  }
});

logoutButton.addEventListener("click", async () => {
  await signOut(auth);
});

openFormButton.addEventListener("click", () => {
  editingMemoId = null;

  clearMemoForm();

  if (selectedCategory !== "全部") {
    setSelectedCategories([selectedCategory]);
  }

  addMemoButton.textContent = "追加";

  openForm();
});

addMemoButton.addEventListener("click", async () => {
  try {
    await addOrUpdateMemo();
  } catch (error) {
    console.error(error);
    alert("メモの保存に失敗しました。Firestoreのルールを確認してください。");
  }
});

editMemoButton.addEventListener("click", () => {
  startEditMemo();
});

cancelEditButton.addEventListener("click", () => {
  cancelEdit();
});

deleteMemoButton.addEventListener("click", async () => {
  try {
    await deleteSelectedMemo();
  } catch (error) {
    console.error(error);
    alert("メモの削除に失敗しました。Firestoreのルールを確認してください。");
  }
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;

  if (unsubscribeMemos) {
    unsubscribeMemos();
    unsubscribeMemos = null;
  }

  memos = [];
  selectedMemoId = null;
  editingMemoId = null;

  clearMemoForm();
  addMemoButton.textContent = "追加";
  closeForm();

  updateAuthUI();
  updateReorderUI();

  if (currentUser) {
    startMemoListener();
  } else {
    showLoginMessage();
  }
});

updateCategoryButton();
updateAuthUI();
updateReorderUI();
showLoginMessage();
